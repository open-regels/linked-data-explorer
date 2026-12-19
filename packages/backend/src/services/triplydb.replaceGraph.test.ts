/**
 * Publishing a service again replaces its own graph, and only that one (#480).
 *
 * TriplyDB has no call that does this: an upload under an existing name lands
 * in a graph with `-1`, `-2` and so on at the end. These tests run the real
 * upload against a stand-in that behaves as TriplyDB did in the trial of
 * 19 December 2026, and look at what is left in the dataset.
 */
jest.mock('../utils/logger', () => {
  const log = { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() };
  return { __esModule: true, logger: log, default: log };
});
const mockRequest = jest.fn();
jest.mock('../utils/outboundHttp', () => ({
  createOutboundClient: () => ({ request: (...args: unknown[]) => mockRequest(...args) }),
}));

import { uploadTtl } from './triplydb.service';

const CONFIG = {
  baseUrl: 'https://api.open-regels.triply.cc',
  account: 'stevengort',
  dataset: 'PublishTest',
  apiToken: 'tok-1',
};
const DATASET = 'https://api.open-regels.triply.cc/datasets/stevengort/PublishTest';
const GRAPH = 'https://regels.overheid.nl/graphs/svb/aow';

interface Stored {
  id: string;
  graphName: string;
  content: string;
}
interface Call {
  method: string;
  url: string;
  data?: unknown;
}
type Answer = { status: number; statusText: string; data: string; headers?: object };

let graphs: Stored[];
let jobs: Record<string, object>;
let calls: string[];
/** Answers a call instead of the stand-in; undefined lets it through. */
let intercept: (call: Call) => Answer | undefined;
let nextId: number;
let pollsUntilFinished: number;

const answer = (status: number, body: unknown = '', headers = {}): Answer => ({
  status,
  statusText: '',
  data: typeof body === 'string' ? body : JSON.stringify(body),
  headers,
});
const id = () => (nextId++).toString(16).padStart(24, '0');
const has = (name: string) => graphs.some((g) => g.graphName === name);
const store = (graphName: string, content: string) => graphs.push({ id: id(), graphName, content });
/** What is in the dataset: content by graph name. */
const contents = () => Object.fromEntries(graphs.map((g) => [g.graphName, g.content]));
const called = (method: string) => calls.filter((c) => c.startsWith(method));

async function triplyDb(call: Call): Promise<Answer> {
  const path = call.url.slice(DATASET.length).split('?')[0];
  calls.push(`${call.method} ${path}`);
  const other = intercept(call);
  if (other) return other;

  if (call.method === 'POST' && path === '/jobs') {
    const name = (call.data as FormData).get('defaultGraphName') as string;
    let free = name;
    for (let n = 1; has(free); n += 1) free = `${name}-${n}`;
    store(free, await ((call.data as FormData).get('file') as File).text());
    const jobId = id();
    jobs[jobId] = { jobId, status: 'finished', graphNames: [free] };
    return answer(200, { jobId, status: 'indexing', graphNames: [] });
  }
  if (call.method === 'GET' && path.startsWith('/jobs/')) {
    const job = jobs[path.split('/')[2]];
    pollsUntilFinished -= 1;
    return answer(200, pollsUntilFinished >= 0 ? { ...job, status: 'indexing' } : job);
  }
  if (call.method === 'GET' && path === '/graphs') {
    return answer(
      200,
      graphs.map(({ id: graphId, graphName }) => ({ id: graphId, graphName }))
    );
  }
  const graph = graphs.find((g) => path === `/graphs/${g.id}`);
  if (call.method === 'DELETE' && graph) {
    graphs = graphs.filter((g) => g !== graph);
    return answer(204);
  }
  if (call.method === 'PATCH' && graph) {
    graph.graphName = JSON.parse(call.data as string).graphName;
    return answer(200, { id: graph.id, graphName: graph.graphName });
  }
  throw new Error(`The stand-in does not know ${call.method} ${path}`);
}

/** The upload, with the waits between two looks at the job skipped. */
async function publish(content: string, graph = GRAPH): Promise<Error | undefined> {
  const result = uploadTtl(CONFIG, content, 'aow', graph).then(
    () => undefined,
    (error: Error) => error
  );
  await jest.advanceTimersByTimeAsync(120_000);
  return result;
}

beforeEach(() => {
  jest.useFakeTimers();
  graphs = [];
  jobs = {};
  calls = [];
  nextId = 1;
  pollsUntilFinished = 0;
  intercept = () => undefined;
  mockRequest.mockReset().mockImplementation(triplyDb);
});
afterEach(() => jest.useRealTimers());

test('a first publication keeps its name; nothing is deleted or renamed', async () => {
  store(`${GRAPH}-leeftijd`, 'another service');

  expect(await publish('new')).toBeUndefined();

  expect(contents()).toEqual({ [GRAPH]: 'new', [`${GRAPH}-leeftijd`]: 'another service' });
  expect([...called('DELETE'), ...called('PATCH')]).toEqual([]);
});

test('publishing again, twice, leaves one graph under its own name with the last content', async () => {
  await publish('one');
  expect(await publish('two')).toBeUndefined();
  expect(contents()).toEqual({ [GRAPH]: 'two' });

  expect(await publish('three')).toBeUndefined();
  expect(contents()).toEqual({ [GRAPH]: 'three' });
});

test('no other graph is touched, not even one that ends in -1', async () => {
  store(GRAPH, 'old');
  store(`${GRAPH}-1`, 'somebody else');
  store('https://regels.overheid.nl/graphs/svb', 'shorter');

  expect(await publish('new')).toBeUndefined();

  expect(contents()).toEqual({
    [GRAPH]: 'new',
    [`${GRAPH}-1`]: 'somebody else',
    'https://regels.overheid.nl/graphs/svb': 'shorter',
  });
});

test('the old graph goes only after the upload has finished', async () => {
  store(GRAPH, 'old');
  pollsUntilFinished = 3;

  expect(await publish('new')).toBeUndefined();

  expect(calls.filter((c) => c.startsWith('GET /jobs/'))).toHaveLength(4);
  expect(calls.findIndex((c) => c.startsWith('DELETE'))).toBeGreaterThan(
    calls.map((c) => c.startsWith('GET /jobs/')).lastIndexOf(true)
  );
  expect(contents()).toEqual({ [GRAPH]: 'new' });
});

test('finds the old graph on a later page of the list', async () => {
  store(GRAPH, 'old');
  const oldId = graphs[0].id;
  intercept = ({ method, url }) => {
    if (method !== 'GET' || !url.startsWith(`${DATASET}/graphs`)) return undefined;
    const page = (list: Stored[], headers = {}) => answer(200, list, headers);
    return url.includes('page=2')
      ? page(graphs.filter((g) => g.id === oldId))
      : page(
          graphs.filter((g) => g.id !== oldId),
          { link: `<${DATASET}/graphs?page=2>; rel="next"` }
        );
  };

  expect(await publish('new')).toBeUndefined();

  expect(contents()).toEqual({ [GRAPH]: 'new' });
});

test('does not follow a next page outside this dataset', async () => {
  store(GRAPH, 'old');
  intercept = ({ method, url }) =>
    method === 'GET' && url === `${DATASET}/graphs`
      ? answer(200, graphs, { link: '<https://evil.example/graphs?page=2>; rel="next"' })
      : undefined;

  expect(await publish('new')).toBeInstanceOf(Error);

  expect(mockRequest.mock.calls.map(([c]) => c.url).join()).not.toContain('evil.example');
  expect(contents()[GRAPH]).toBe('old');
});

test.each([
  ['error', { status: 'error', error: { message: 'Syntax error on line 3' } }, 'Syntax error'],
  ['canceled', { status: 'canceled' }, 'canceled'],
])('keeps the old graph when the job ends as %s', async (_label, job, reason) => {
  store(GRAPH, 'old');
  intercept = ({ method, url }) =>
    method === 'GET' && url.includes('/jobs/') ? answer(200, job) : undefined;

  expect((await publish('new'))?.message).toContain(reason);

  expect(contents()[GRAPH]).toBe('old');
  expect(called('DELETE')).toEqual([]);
});

test('keeps the old graph when the job does not finish in time, and says so', async () => {
  store(GRAPH, 'old');
  pollsUntilFinished = Infinity;

  expect((await publish('new'))?.message).toMatch(/still processing/);

  expect(contents()[GRAPH]).toBe('old');
  expect(called('DELETE')).toEqual([]);
});

test.each([
  ['no graph', []],
  ['two graphs', [`${GRAPH}-1`, `${GRAPH}-2`]],
  ['a graph with another name', ['https://regels.overheid.nl/graphs/uwv/ww']],
])('deletes nothing when the job names %s', async (_label, graphNames) => {
  store(GRAPH, 'old');
  intercept = ({ method, url }) =>
    method === 'GET' && url.includes('/jobs/')
      ? answer(200, { status: 'finished', graphNames })
      : undefined;

  expect(await publish('new')).toBeInstanceOf(Error);

  expect(contents()[GRAPH]).toBe('old');
  expect(called('DELETE')).toEqual([]);
});

test('never calls DELETE without a graph id, which would empty the dataset', async () => {
  store(GRAPH, 'old');
  intercept = ({ method, url }) =>
    method === 'GET' && url === `${DATASET}/graphs`
      ? answer(
          200,
          graphs.map(({ graphName }) => ({ graphName, id: '' }))
        )
      : undefined;

  expect(await publish('new')).toBeInstanceOf(Error);

  expect(called('DELETE')).toEqual([]);
});

test('takes the new graph away when the old one cannot be deleted', async () => {
  store(GRAPH, 'old');
  const oldId = graphs[0].id;
  intercept = ({ method, url }) =>
    method === 'DELETE' && url.endsWith(oldId) ? answer(403, { message: 'No rights' }) : undefined;

  const error = await publish('new');

  expect(error?.message).toContain('No rights');
  expect(error?.message).toContain('nothing was published');
  expect(contents()).toEqual({ [GRAPH]: 'old' });
});

test('keeps the new graph when the old one went although its delete gave an error', async () => {
  store(GRAPH, 'old');
  const oldId = graphs[0].id;
  intercept = ({ method, url }) => {
    if (method !== 'DELETE' || !url.endsWith(oldId)) return undefined;
    graphs = graphs.filter((g) => g.id !== oldId);
    return answer(504);
  };

  expect(await publish('new')).toBeUndefined();

  expect(contents()).toEqual({ [GRAPH]: 'new' });
});

test('tries the rename once more', async () => {
  store(GRAPH, 'old');
  let first = true;
  intercept = ({ method }) => {
    if (method !== 'PATCH' || !first) return undefined;
    first = false;
    return answer(502);
  };

  expect(await publish('new')).toBeUndefined();

  expect(contents()).toEqual({ [GRAPH]: 'new' });
});

test('says under which name the publication is when the rename keeps failing', async () => {
  store(GRAPH, 'old');
  intercept = ({ method }) => (method === 'PATCH' ? answer(500, 'boom') : undefined);

  const error = await publish('new');

  expect(error?.message).toContain(`${GRAPH}-1`);
  expect(error?.message).toMatch(/Rename/);
  expect(contents()).toEqual({ [`${GRAPH}-1`]: 'new' });
});

test('two publications of one service at the same moment leave one graph', async () => {
  store(GRAPH, 'old');
  pollsUntilFinished = 2;

  expect(await Promise.all([publish('a'), publish('b')])).toEqual([undefined, undefined]);

  expect(contents()).toEqual({ [GRAPH]: 'b' });
});

test('a failed publication does not block the next one', async () => {
  intercept = ({ method }) => (method === 'POST' ? answer(500, 'boom') : undefined);
  expect((await publish('a'))?.message).toBe('TriplyDB upload failed: 500 boom');

  intercept = () => undefined;
  expect(await publish('b')).toBeUndefined();
  expect(contents()).toEqual({ [GRAPH]: 'b' });
});
