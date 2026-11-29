import { Namespace } from 'socket.io';
import { ChildProcess } from 'child_process';
import { adbService } from '../services/adb.service';
import { config } from '../config';
import { serialParam } from '../validators/device.validator';
import { logger } from '../utils/logger';

export function setupShellSocket(nsp: Namespace): void {
  nsp.on('connection', (socket) => {
    logger.info(`Shell socket connected: ${socket.id}`);
    let shellProcess: ChildProcess | null = null;
    let startupTimer: ReturnType<typeof setTimeout> | undefined;

    const stopShell = () => {
      clearTimeout(startupTimer);
      const previous = shellProcess;
      shellProcess = null;
      previous?.kill();
    };

    socket.on('shell:open', (data: unknown) => {
      const parsed = serialParam.safeParse(data);
      if (!parsed.success) {
        socket.emit('shell:error', { message: 'Invalid device serial' });
        return;
      }
      stopShell();
      // Node pipes are not a TTY. Force a device PTY for the prompt, echo,
      // command history and terminal control keys.
      let child: ChildProcess;
      try {
        child = adbService.spawnProcess(parsed.data.serial, ['shell', '-tt']);
      } catch (error) {
        socket.emit('shell:error', { message: (error as Error).message });
        return;
      }
      shellProcess = child;
      let ready = false;
      const fail = (error: Error) => {
        if (shellProcess !== child) return;
        socket.emit('shell:error', { message: error.message });
        stopShell();
      };
      startupTimer = setTimeout(() => fail(new Error('ADB shell connection timed out')), config.commandTimeout);

      child.stdout?.on('data', (chunk: Buffer) => {
        if (shellProcess !== child) return;
        if (!ready) {
          ready = true;
          clearTimeout(startupTimer);
          socket.emit('shell:ready', {});
        }
        socket.emit('shell:output', { data: chunk.toString() });
      });

      child.stderr?.on('data', (chunk: Buffer) => {
        if (shellProcess !== child) return;
        socket.emit('shell:output', { data: chunk.toString() });
      });

      child.on('error', fail);
      child.stdin?.on('error', fail);
      child.on('close', () => {
        if (shellProcess !== child) return;
        clearTimeout(startupTimer);
        shellProcess = null;
        socket.emit('shell:close', {});
      });
    });

    socket.on('shell:input', (data: { data: string }) => {
      if (shellProcess?.stdin?.writable && typeof data?.data === 'string') {
        shellProcess.stdin.write(data.data);
      }
    });

    socket.on('shell:close', stopShell);

    socket.on('disconnect', () => {
      logger.info(`Shell socket disconnected: ${socket.id}`);
      stopShell();
    });
  });
}
