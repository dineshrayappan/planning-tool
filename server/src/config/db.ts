import mongoose from 'mongoose';

let replicaSetSupported = false;

export async function connectDB(uri: string): Promise<void> {
  await mongoose.connect(uri);
  try {
    const admin = mongoose.connection.db?.admin();
    if (admin) {
      const info = await admin.command({ hello: 1 });
      replicaSetSupported = Boolean(info.setName);
    }
  } catch {
    replicaSetSupported = false;
  }
  console.log(
    `MongoDB connected (${replicaSetSupported ? 'replica set transactions enabled' : 'standalone mode'})`
  );
}

/**
 * Runs a callback inside a MongoDB transaction when connected to a replica set,
 * otherwise executes directly so local standalone dev environments still work smoothly.
 */
export async function withTransaction<T>(
  fn: (session: mongoose.ClientSession | null) => Promise<T>
): Promise<T> {
  if (!replicaSetSupported) {
    return fn(null);
  }
  const session = await mongoose.startSession();
  try {
    let result!: T;
    await session.withTransaction(async () => {
      result = await fn(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}
