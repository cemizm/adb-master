import { createSocket } from 'dgram';
import * as dnsPacket from 'dns-packet';

const service = '_adb-tls-connect._tcp.local';
const normalize = (name: string) => name.replace(/\.$/, '').toLowerCase();

/** Read only this device's TLS connection service, never the temporary pairing service. */
export function advertisedPort(packet: dnsPacket.DecodedPacket, hardwareSerial: string): number | undefined {
  if (packet.type !== 'response') return undefined;
  const records = [...(packet.answers ?? []), ...(packet.additionals ?? [])];
  for (const record of records) {
    if (record.type !== 'SRV' || record.ttl === 0) continue;
    const name = normalize(record.name);
    if (!name.endsWith(`.${service}`)) continue;
    const txt = records.find((entry) => entry.type === 'TXT' && normalize(entry.name) === name);
    const serial = txt?.type === 'TXT'
      ? (Array.isArray(txt.data) ? txt.data : [txt.data]).map((value) => value.toString()).find((value) => value.startsWith('serial='))?.slice(7)
      : undefined;
    if (serial ? serial !== hardwareSerial : !name.startsWith(`adb-${hardwareSerial.toLowerCase()}-`)) continue;
    if (record.data.port > 0 && record.data.port <= 65535) return record.data.port;
  }
  return undefined;
}

/** Direct mDNS queries also work from a Docker bridge, without a multicast relay or host networking. */
export function discoverWirelessPort(host: string, hardwareSerial: string, timeout = 2000, port = 5353): Promise<number | undefined> {
  return new Promise((resolve) => {
    const socket = createSocket('udp4');
    let finished = false;
    const finish = (result?: number) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      socket.close();
      resolve(result);
    };
    const timer = setTimeout(() => finish(), timeout);
    socket.on('error', () => finish());
    socket.on('message', (message) => {
      try {
        const result = advertisedPort(dnsPacket.decode(message), hardwareSerial);
        if (result !== undefined) finish(result);
      } catch { /* Ignore malformed or unrelated DNS messages until the deadline. */ }
    });
    const query = dnsPacket.encode({ type: 'query', id: 0, questions: [{ type: 'PTR', name: service }] });
    query.writeUInt16BE(0x8001, query.length - 2); // IN class, request a unicast response.
    // A connected UDP socket accepts responses only from this device's mDNS endpoint.
    socket.connect(port, host, () => socket.send(query, (error) => { if (error) finish(); }));
  });
}
