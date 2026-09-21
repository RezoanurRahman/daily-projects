import { createApp } from './app';
import { ShipmentStore } from './store';

const configuredPort = Number(process.env.PORT ?? 3000);
const port = Number.isFinite(configuredPort) && configuredPort > 0 ? configuredPort : 3000;
const host = '0.0.0.0';

const server = createApp(new ShipmentStore());

server.listen(port, host, () => {
  const boundPort = server.address().port;
  console.log(
    `Parcel Pilot API listening on http://localhost:${boundPort} (bound to ${host}:${boundPort})`,
  );
});

function shutdown(): void {
  server.close(() => process.exit(0));
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
