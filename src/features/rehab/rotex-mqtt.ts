import { connect, type MqttClient } from "mqtt";
import { isRotexPublication, parseRotexReading, type getRotexConfig, type RotexReading, type RotexReceiveEvent } from "./rotex-protocol";

type Broker = NonNullable<ReturnType<typeof getRotexConfig>>;
export class RotexMqttError extends Error {}

async function closeSubscription(client: MqttClient, topic: string) {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    if (client.connected) {
      await Promise.race([
        client.unsubscribeAsync(topic).catch(() => undefined),
        new Promise<void>(resolve => { timeout = setTimeout(resolve, 750); }),
      ]);
    }
  } finally {
    clearTimeout(timeout);
    await client.endAsync(true);
  }
}

export async function listenForRotexResults(broker: Broker, signal: AbortSignal, report: (event: RotexReceiveEvent) => void,
  handleReading: (reading: RotexReading, receivedAt: Date) => Promise<boolean>) {
  if (signal.aborted) return false;

  const client = connect(broker.url, {
    username: broker.username,
    password: broker.password,
    protocolVersion: 5,
    clean: true,
    properties: { sessionExpiryInterval: 0, maximumPacketSize: 4096 },
    rejectUnauthorized: true,
    reconnectPeriod: 2000,
    connectTimeout: 8000,
    resubscribe: false,
  });

  let abort = () => {};
  try {
    return await new Promise<boolean>((resolve, reject) => {
      let finished = false;
      let ready = false;
      let connection = 0;
      let lastEvent: RotexReceiveEvent["type"] | undefined;
      function status(type: "connecting" | "reconnecting" | "ready" | "invalid") {
        if (finished || lastEvent === type) return;
        lastEvent = type;
        report({ type });
      }
      abort = () => { finished = true; resolve(false); };
      signal.addEventListener("abort", abort, { once: true });
      client.on("error", (error: Error & { code?: number | string }) => {
        if (finished) return;
        if (typeof error.code === "number" && error.code >= 128) {
          finished = true;
          reject(new RotexMqttError("Broker menolak koneksi MQTT. Periksa versi MQTT dan izin akun."));
        } else if (!client.connected) status("reconnecting");
      });
      client.on("close", () => {
        connection++;
        ready = false;
        status("reconnecting");
      });
      client.on("connect", () => {
        if (finished) return;
        const current = connection;
        client.subscribe(broker.topic, { qos: 1, rap: true, rh: 2 }, (error, grants) => {
          if (finished || current !== connection || !client.connected) return;
          if (error || grants?.[0]?.qos !== 1) {
            finished = true;
            reject(new RotexMqttError("Broker belum mengizinkan langganan hasil ROTEX dengan QoS 1."));
            return;
          }
          ready = true;
          status("ready");
        });
      });
      client.handleMessage = (packet, done) => {
        if (finished || signal.aborted || !ready || packet.topic !== broker.topic || packet.qos !== 1 || packet.retain) return done();
        const payload = typeof packet.payload === "string" ? Buffer.from(packet.payload) : packet.payload;
        const reading = parseRotexReading(payload);
        if (!reading) {
          status("invalid");
          return done();
        }
        if (!isRotexPublication(packet, reading.result_id)) return done();
        // MQTT.js waits for this callback before dispatching the next PUBLISH.
        void handleReading(reading, new Date()).then(shouldClose => {
          if (!finished && shouldClose) {
            finished = true;
            resolve(true);
          }
        }, error => {
          if (!finished) {
            finished = true;
            reject(error);
          }
        }).finally(done);
      };
      if (signal.aborted) abort();
      else status("connecting");
    });
  } finally {
    signal.removeEventListener("abort", abort);
    await closeSubscription(client, broker.topic);
  }
}
