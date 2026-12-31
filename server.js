const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*", methods: ["GET", "POST"] }
});

const rooms = new Map();
const playerRooms = new Map();
const MAX_ROUNDS = 5;
const WINS_TO_MATCH = 3;

function makeCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code;
  do {
    code = Array.from({ length: 5 }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
  } while (rooms.has(code));
  return code;
}

function publicState(room) {
  return {
    code: room.code,
    status: room.status,
    round: room.round,
    maxRounds: MAX_ROUNDS,
    winsToMatch: WINS_TO_MATCH,
    players: room.players.map((id, index) => ({
      id,
      number: index + 1,
      connected: io.sockets.sockets.has(id),
      score: room.scores[id] || 0
    })),
    scores: { ...room.scores }
  };
}

function emitState(room) {
  io.to(room.code).emit("room:state", publicState(room));
}

function reply(ack, data) {
  if (typeof ack === "function") ack(data);
}

function fail(socket, ack, message) {
  const result = { ok: false, error: message, message };
  socket.emit("room:error", result);
  reply(ack, result);
}

function beginRound(room) {
  room.status = "playing";
  room.dead.clear();
  room.ready.clear();
  io.to(room.code).emit("round:started", {
    code: room.code,
    round: room.round,
    maxRounds: MAX_ROUNDS,
    scores: { ...room.scores }
  });
  emitState(room);
}

function finishRound(room, loserId) {
  if (room.status !== "playing") return;
  const winnerId = room.players.find(id => id !== loserId);
  if (!winnerId) return;

  room.status = "between";
  room.scores[winnerId] = (room.scores[winnerId] || 0) + 1;
  const result = {
    round: room.round,
    loserId,
    winnerId,
    scores: { ...room.scores },
    nextRound: room.round < MAX_ROUNDS &&
      room.scores[winnerId] < WINS_TO_MATCH &&
      room.scores[loserId] < WINS_TO_MATCH
  };

  io.to(room.code).emit("round:result", result);
  emitState(room);

  if (room.scores[winnerId] >= WINS_TO_MATCH ||
      room.scores[loserId] >= WINS_TO_MATCH ||
      room.round >= MAX_ROUNDS) {
    room.status = "finished";
    const championId = room.scores[room.players[0]] === room.scores[room.players[1]]
      ? null
      : (room.scores[room.players[0]] > room.scores[room.players[1]]
        ? room.players[0] : room.players[1]);
    io.to(room.code).emit("match:finished", {
      championId,
      scores: { ...room.scores },
      roundsPlayed: room.round
    });
    emitState(room);
  } else {
    room.round += 1;
  }
}

app.get("/", (_req, res) => {
  res.status(200).send("No Coin Rush X1 server online!");
});

app.get("/health", (_req, res) => {
  res.status(200).json({
    status: "ok",
    service: "no-coin-rush-x1",
    rooms: rooms.size,
    time: new Date().toISOString()
  });
});

io.on("connection", socket => {
  console.log("Jogador conectado:", socket.id);
  socket.emit("server:ready", {
    ok: true,
    message: "Conectado ao servidor do No Coin Rush!"
  });

  socket.on("room:create", (payload = {}, ack) => {
    if (playerRooms.has(socket.id)) {
      return fail(socket, ack, "Você já está em uma sala.");
    }
    const code = makeCode();
    const room = {
      code,
      players: [socket.id],
      scores: { [socket.id]: 0 },
      round: 1,
      status: "waiting",
      dead: new Set(),
      ready: new Set()
    };
    rooms.set(code, room);
    playerRooms.set(socket.id, code);
    socket.join(code);
    const data = { ok: true, code, room: publicState(room) };
    socket.emit("room:created", data);
    reply(ack, data);
    emitState(room);
  });

  socket.on("room:join", (payload = {}, ack) => {
    const code = String(payload.code || payload.roomCode || "").trim().toUpperCase();
    const room = rooms.get(code);
    if (!room) return fail(socket, ack, "Sala não encontrada.");
    if (room.status !== "waiting" || room.players.length !== 1) {
      return fail(socket, ack, "Essa sala não está disponível.");
    }
    if (playerRooms.has(socket.id)) {
      return fail(socket, ack, "Você já está em uma sala.");
    }
    room.players.push(socket.id);
    room.scores[socket.id] = 0;
    playerRooms.set(socket.id, code);
    socket.join(code);
    const data = { ok: true, code, room: publicState(room) };
    socket.emit("room:joined", data);
    reply(ack, data);
    io.to(code).emit("match:started", {
      code,
      round: 1,
      maxRounds: MAX_ROUNDS,
      winsToMatch: WINS_TO_MATCH,
      scores: { ...room.scores }
    });
    beginRound(room);
  });

  socket.on("round:dead", (payload = {}, ack) => {
    const code = playerRooms.get(socket.id);
    const room = code && rooms.get(code);
    if (!room || room.status !== "playing" || !room.players.includes(socket.id)) {
      return fail(socket, ack, "Não há rodada ativa.");
    }
    if (room.dead.has(socket.id)) {
      return reply(ack, { ok: true, duplicate: true });
    }
    room.dead.add(socket.id);
    reply(ack, { ok: true });
    finishRound(room, socket.id);
  });

  socket.on("round:ready", (payload = {}, ack) => {
    const code = playerRooms.get(socket.id);
    const room = code && rooms.get(code);
    if (!room || room.status !== "between") {
      return fail(socket, ack, "A próxima rodada ainda não está disponível.");
    }
    room.ready.add(socket.id);
    reply(ack, { ok: true });
    if (room.ready.size === 2) beginRound(room);
  });

  socket.on("room:leave", (_payload, ack) => {
    const code = playerRooms.get(socket.id);
    const room = code && rooms.get(code);
    if (room) {
      room.players = room.players.filter(id => id !== socket.id);
      delete room.scores[socket.id];
      playerRooms.delete(socket.id);
      socket.leave(code);
      if (room.players.length === 0) {
        rooms.delete(code);
      } else {
        io.to(code).emit("room:closed", { reason: "O outro jogador saiu da sala." });
        rooms.delete(code);
        const other = room.players[0];
        playerRooms.delete(other);
      }
    }
    reply(ack, { ok: true });
  });

  socket.on("disconnect", reason => {
    const code = playerRooms.get(socket.id);
    const room = code && rooms.get(code);
    if (room) {
      room.players = room.players.filter(id => id !== socket.id);
      delete room.scores[socket.id];
      playerRooms.delete(socket.id);
      if (room.players.length === 0) {
        rooms.delete(code);
      } else {
        io.to(code).emit("room:closed", { reason: "O outro jogador desconectou." });
        const other = room.players[0];
        playerRooms.delete(other);
        rooms.delete(code);
      }
    }
    console.log("Jogador desconectado:", socket.id, reason);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, "0.0.0.0", () => {
  console.log(`Servidor iniciado na porta ${PORT}`);
});
