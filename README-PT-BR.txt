NO COIN RUSH — SERVIDOR X1 ONLINE
=================================

ESTADO ATUAL
- Servidor Node.js com Express e Socket.IO.
- Endpoint /health para verificar se o servidor está respondendo.
- Criação de sala com código de 6 caracteres.
- Entrada de um segundo jogador pelo código.
- Rodadas com pontuação por jogador.
- Melhor de 5 rodadas: vence quem alcançar 3 vitórias primeiro.
- Avisos de resultado de rodada e campeão.

SERVIDOR
URL: https://no-coin-rush-x1.onrender.com
Verificação: https://no-coin-rush-x1.onrender.com/health

IMPORTANTE
O endpoint /health confirma somente que o servidor está ativo. A partida
completa ainda precisa ser validada com dois jogadores e com a versão HTML
do jogo publicada e conectada ao mesmo servidor.

EVENTOS SOCKET.IO
Cliente -> servidor:
- room:create
- room:join { code }
- round:dead
- round:ready
- room:leave

Servidor -> cliente:
- server:ready
- room:created
- room:joined
- room:state
- room:error
- match:started
- round:started
- round:result
- match:finished
- room:closed

PUBLICAÇÃO
O Render está conectado ao repositório GitHub e usa:
- Build Command: npm install
- Start Command: npm start

Não compartilhe senhas, códigos de autenticação ou dados privados.
