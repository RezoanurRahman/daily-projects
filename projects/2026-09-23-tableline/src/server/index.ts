import { createServer } from "./app.js";

const requestedPort = Number.parseInt(process.env["PORT"] ?? "", 10);
const port = Number.isFinite(requestedPort) && requestedPort > 0 ? requestedPort : 4173;

const server = createServer();

server.listen(port, () => {
  console.log(`Tableline ready on http://localhost:${port} (API: /api/health)`);
});

export { server };
