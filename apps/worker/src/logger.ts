import pino, { type DestinationStream, type Logger } from "pino";

export interface WorkerLoggerOptions {
  readonly level?: string;
  readonly destination?: DestinationStream;
}

export function createWorkerLogger(options: WorkerLoggerOptions = {}): Logger {
  const config: pino.LoggerOptions = {
    level: options.level ?? process.env.LOG_LEVEL ?? "info",
    base: null,
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: {
      level: (label) => ({ level: label }),
    },
  };
  return options.destination ? pino(config, options.destination) : pino(config);
}
