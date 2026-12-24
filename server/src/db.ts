import mongoose from 'mongoose';
import type { DatabaseConnectionState, DatabaseStatus } from '../../shared/types.js';

const STATE_BY_READY_STATE: Record<number, DatabaseConnectionState> = {
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting',
};

const MESSAGE_BY_STATE: Record<DatabaseConnectionState, string> = {
  disconnected: 'MongoDB is not connected.',
  connected: 'MongoDB connection is active.',
  connecting: 'MongoDB connection is in progress.',
  disconnecting: 'MongoDB is disconnecting.',
};

export function getDatabaseStatus(
  uriConfigured: boolean,
  readyState: number = mongoose.connection.readyState,
): DatabaseStatus {
  const state = STATE_BY_READY_STATE[readyState] ?? 'disconnected';

  let message = MESSAGE_BY_STATE[state];
  if (!uriConfigured && state === 'disconnected') {
    message = 'MONGODB_URI is not configured; MongoDB is unavailable.';
  }

  return {
    state,
    readyState,
    configured: uriConfigured,
    message,
  };
}

export async function connectDatabase(
  uri: string | undefined,
  serverSelectionTimeoutMS = 3000,
): Promise<DatabaseStatus> {
  if (!uri) {
    return getDatabaseStatus(false, mongoose.connection.readyState);
  }
  if (!uri.startsWith('mongodb://') && !uri.startsWith('mongodb+srv://')) {
    console.warn('[repolens] Unsupported MONGODB_URI scheme. Continuing without DB.');
    return getDatabaseStatus(false, mongoose.connection.readyState);
  }

  try {
    await mongoose.connect(uri, {
      serverSelectionTimeoutMS,
    });
    return getDatabaseStatus(true, mongoose.connection.readyState);
  } catch (error) {
    const reason = error instanceof Error ? error.name : 'ConnectionError';
    console.warn(`[repolens] MongoDB unavailable at startup (${reason}). Continuing without DB.`);
    return getDatabaseStatus(true, mongoose.connection.readyState);
  }
}

export async function disconnectDatabase(): Promise<void> {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}
