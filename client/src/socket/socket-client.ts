import { io } from 'socket.io-client';

function createSocket(namespace: string) {
  return io(namespace, {
    transports: ['websocket', 'polling'],
    autoConnect: false,
  });
}

export const devicesSocket = createSocket('/devices');
export const logcatSocket = createSocket('/logcat');
export const shellSocket = createSocket('/shell');
export const screenSocket = createSocket('/screen');
