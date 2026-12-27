const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

app.get("/", (_req, res) => {
  res.status(200).send("No Coin Rush X1 server online!");
});

app.get("/health", (_req, res) => {
  res.status(200).json({
    status: "ok",
    service: "no-coin-rush-x1",
    time: new Date().toISOString()
  });
});

io.on("connection", (socket) => {
  console.log("Jogador conectado:", socket.id);

  socket.emit("server:ready", {
    ok: true,
    message: "Conectado ao servidor do No Coin Rush!"
  });

  socket.on("disconnect", (reason) => {
    console.log("Jogador desconectado:", socket.id, reason);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, "0.0.0.0", () => {
  console.log(`Servidor iniciado na porta ${PORT}`);
});
