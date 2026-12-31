const express = require("express");
const http = require("http");
const path = require("path");
const fs = require("fs");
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
    code = Array.from({ length: 6 }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
  } while (rooms.has(code));
  return code;
}

function stateFor(room) {
  return {
    code: room.code,
    status: room.status,
    round: room.round,
    wins: { ...room.wins },
    players: room.players.map((id, index) => ({
      socketId: id,
      number: index + 1,
      connected: io.sockets.sockets.has(id),
      wins: room.wins[id] || 0
    }))
  };
}

function emitState(room) {
  io.to(room.code).emit("room:state", stateFor(room));
}

function ackReply(ack, data) {
  if (typeof ack === "function") ack(data);
}

function fail(socket, ack, message) {
  const result = { ok: false, message };
  socket.emit("room:error", result);
  ackReply(ack, result);
}

function beginRound(room, announce = true) {
  room.status = "playing";
  room.dead.clear();
  room.ready.clear();
  if (announce) {
    io.to(room.code).emit("round:started", {
      round: room.round,
      maxRounds: MAX_ROUNDS,
      wins: { ...room.wins }
    });
  }
  emitState(room);
}

function finishRound(room, loserId) {
  if (room.status !== "playing") return;
  const winnerId = room.players.find(id => id !== loserId);
  if (!winnerId) return;

  room.status = "between";
  room.wins[winnerId] = (room.wins[winnerId] || 0) + 1;

  const matchOver =
    room.wins[winnerId] >= WINS_TO_MATCH ||
    room.wins[loserId] >= WINS_TO_MATCH ||
    room.round >= MAX_ROUNDS;

  io.to(room.code).emit("round:result", {
    round: room.round,
    winnerSocketId: winnerId,
    loserSocketId: loserId,
    wins: { ...room.wins },
    matchOver
  });

  if (matchOver) {
    room.status = "finished";
    io.to(room.code).emit("match:finished", {
      championSocketId: winnerId,
      wins: { ...room.wins },
      roundsPlayed: room.round
    });
  } else {
    room.round += 1;
  }
  emitState(room);
}

function closeRoom(room, message) {
  io.to(room.code).emit("room:closed", { message });
  for (const id of room.players) playerRooms.delete(id);
  rooms.delete(room.code);
}

app.get("/", (_req, res) => {
  const gameFile = path.join(__dirname, "index.html");
  if (fs.existsSync(gameFile)) return res.sendFile(gameFile);
  res.status(200).send("No Coin Rush X1 server online! O arquivo index.html do jogo ainda não foi publicado.");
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

  socket.on("room:create", (_payload = {}, ack) => {
    if (playerRooms.has(socket.id)) {
      return fail(socket, ack, "Você já está em uma sala.");
    }

    const code = makeCode();
    const room = {
      code,
      players: [socket.id],
      wins: { [socket.id]: 0 },
      round: 1,
      status: "waiting",
      dead: new Set(),
      ready: new Set()
    };
    rooms.set(code, room);
    playerRooms.set(socket.id, code);
    socket.join(code);

    const result = { ok: true, code, room: stateFor(room) };
    ackReply(ack, result);
    socket.emit("room:created", result);
    emitState(room);
  });

  socket.on("room:join", (payload = {}, ack) => {
    const code = String(payload.code || payload.roomCode || "").trim().toUpperCase();
    const room = rooms.get(code);

    if (!/^[A-Z0-9]{6}$/.test(code)) {
      return fail(socket, ack, "O código precisa ter 6 caracteres.");
    }
    if (!room) return fail(socket, ack, "Sala não encontrada.");
    if (room.status !== "waiting" || room.players.length !== 1) {
      return fail(socket, ack, "Essa sala não está disponível.");
    }
    if (playerRooms.has(socket.id)) {
      return fail(socket, ack, "Você já está em uma sala.");
    }

    room.players.push(socket.id);
    room.wins[socket.id] = 0;
    playerRooms.set(socket.id, code);
    socket.join(code);

    const result = { ok: true, code, room: stateFor(room) };
    ackReply(ack, result);
    socket.emit("room:joined", result);

    io.to(code).emit("match:started", {
      round: 1,
      maxRounds: MAX_ROUNDS,
      winsToMatch: WINS_TO_MATCH,
      wins: { ...room.wins }
    });
    beginRound(room, false);
  });

  socket.on("round:dead", (_payload = {}, ack) => {
    const code = playerRooms.get(socket.id);
    const room = code && rooms.get(code);
    if (!room || room.status !== "playing" || !room.players.includes(socket.id)) {
      return fail(socket, ack, "Não há rodada ativa.");
    }
    if (room.dead.has(socket.id)) {
      return ackReply(ack, { ok: true, duplicate: true });
    }

    room.dead.add(socket.id);
    ackReply(ack, { ok: true });
    finishRound(room, socket.id);
  });

  socket.on("round:ready", (_payload = {}, ack) => {
    const code = playerRooms.get(socket.id);
    const room = code && rooms.get(code);
    if (!room || room.status !== "between") {
      return fail(socket, ack, "A próxima rodada ainda não está disponível.");
    }
    room.ready.add(socket.id);
    ackReply(ack, { ok: true });
    if (room.ready.size === 2) beginRound(room);
  });

  socket.on("room:leave", (_payload, ack) => {
    const code = playerRooms.get(socket.id);
    const room = code && rooms.get(code);
    if (room) closeRoom(room, "O outro jogador saiu da sala.");
    ackReply(ack, { ok: true });
  });

  socket.on("disconnect", reason => {
    const code = playerRooms.get(socket.id);
    const room = code && rooms.get(code);
    if (room) closeRoom(room, "O outro jogador desconectou.");
    console.log("Jogador desconectado:", socket.id, reason);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, "0.0.0.0", () => {
  console.log(`Servidor iniciado na porta ${PORT}`);
});
