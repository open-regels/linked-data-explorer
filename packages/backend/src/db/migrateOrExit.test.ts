const DATABASE_URL = 'postgresql://u:secret@db:5432/lde';

jest.mock('../utils/logger', () => ({
  __esModule: true,
  default: { error: jest.fn(), warn: jest.fn(), info: jest.fn() },
}));
jest.mock('../utils/config', () => ({
  config: { database: { url: 'postgresql://u:secret@db:5432/lde' } },
}));
jest.mock('./migrate', () => ({ migrate: jest.fn() }));

import logger from '../utils/logger';
import { config } from '../utils/config';
import { migrate } from './migrate';
import { migrateOrExit } from './migrateOrExit';

const mockError = logger.error as jest.Mock;

beforeEach(() => {
  mockError.mockReset();
});

describe('migrateOrExit (#422)', () => {
  it('returns without exiting when the migrations succeed', async () => {
    const exit = jest.fn();

    await migrateOrExit(() => Promise.resolve(), exit);

    expect(exit).not.toHaveBeenCalled();
    expect(mockError).not.toHaveBeenCalled();
  });

  it('exits 1 and logs the reason when the migrations fail', async () => {
    const exit = jest.fn();

    await migrateOrExit(
      () => Promise.reject(new Error('connect ECONNREFUSED 127.0.0.1:5432')),
      exit
    );

    expect(exit).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(1);
    expect(mockError).toHaveBeenCalledTimes(1);
    expect(mockError.mock.calls[0][1].error).toContain('ECONNREFUSED');
  });

  it('never logs the connection string', async () => {
    const exit = jest.fn();

    await migrateOrExit(
      () => Promise.reject(new Error(`could not connect to ${DATABASE_URL}`)),
      exit
    );

    const logged = JSON.stringify(mockError.mock.calls);
    expect(logged).not.toContain('secret');
    expect(logged).not.toContain(DATABASE_URL);
    expect(logged).toContain('[DATABASE_URL]');
    expect(exit).toHaveBeenCalledWith(1);
  });

  it('logs the reason unchanged when no database URL is configured', async () => {
    const exit = jest.fn();
    config.database.url = '';
    try {
      await migrateOrExit(() => Promise.reject(new Error('relation missing')), exit);
    } finally {
      config.database.url = DATABASE_URL;
    }

    expect(mockError.mock.calls[0][1].error).toBe('relation missing');
    expect(exit).toHaveBeenCalledWith(1);
  });

  it('runs the real migrations and exits the process by default', async () => {
    (migrate as jest.Mock).mockRejectedValueOnce(new Error('database down'));
    const exitSpy = jest.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    try {
      await migrateOrExit();

      expect(migrate).toHaveBeenCalledTimes(1);
      expect(exitSpy).toHaveBeenCalledWith(1);
    } finally {
      exitSpy.mockRestore();
    }
  });

  it('handles a rejection that is not an Error', async () => {
    const exit = jest.fn();

    await migrateOrExit(() => Promise.reject('boom'), exit);

    expect(exit).toHaveBeenCalledWith(1);
    expect(mockError.mock.calls[0][1].error).toBe('boom');
  });
});
