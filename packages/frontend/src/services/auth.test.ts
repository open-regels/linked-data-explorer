// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

type Fake = {
  authenticated: boolean;
  token?: string;
  idToken?: string;
  tokenParsed?: Record<string, unknown>;
  init: ReturnType<typeof vi.fn>;
  login: ReturnType<typeof vi.fn>;
  logout: ReturnType<typeof vi.fn>;
  updateToken: ReturnType<typeof vi.fn>;
  createLoginUrl: ReturnType<typeof vi.fn>;
  createLogoutUrl: ReturnType<typeof vi.fn>;
  clearToken: ReturnType<typeof vi.fn>;
};

// Every Keycloak instance the module creates, in order. `prepare` runs on each
// new instance, so a test can decide what the next session check finds.
const kc = vi.hoisted(() => ({
  instances: [] as unknown[],
  config: null as unknown,
  prepare: null as null | ((fake: unknown) => void),
}));

vi.mock('keycloak-js', () => ({
  default: class {
    authenticated = false;
    token: string | undefined = undefined;
    idToken: string | undefined = undefined;
    tokenParsed: Record<string, unknown> | undefined = undefined;
    init = vi.fn(async () => this.authenticated);
    login = vi.fn(async () => undefined);
    logout = vi.fn(async () => undefined);
    updateToken = vi.fn(async () => true);
    createLoginUrl = vi.fn(() => 'https://kc.example/login');
    createLogoutUrl = vi.fn(() => 'https://kc.example/logout');
    clearToken = vi.fn(() => {
      this.authenticated = false;
      this.token = undefined;
    });
    constructor(config: unknown) {
      kc.config = config;
      kc.instances.push(this);
      kc.prepare?.(this);
    }
  },
}));

// A same-origin BroadcastChannel stand-in: post() delivers to every open channel
// of that name, as the callback page's message reaches every tab.
const bus = vi.hoisted(() => ({
  channels: [] as Array<{ name: string; onmessage: ((e: { data: unknown }) => void) | null }>,
  post(name: string, data: unknown) {
    bus.channels.filter((c) => c.name === name).forEach((c) => c.onmessage?.({ data }));
  },
}));
class FakeChannel {
  onmessage: ((e: { data: unknown }) => void) | null = null;
  constructor(public name: string) {
    bus.channels.push(this);
  }
  postMessage(data: unknown) {
    bus.post(this.name, data);
  }
  close() {
    bus.channels = bus.channels.filter((c) => c !== this);
  }
}

const SILENT = `${window.location.origin}/silent-check-sso.html`;
const CALLBACK = `${window.location.origin}/auth-callback.html`;

/**
 * A fresh copy of the module. It creates no Keycloak instance at import, so
 * that importing it without the settings cannot throw; `prepare` runs on the
 * first instance, the one initAuth creates, before it is initialised.
 */
async function load(prepare?: (fake: Fake) => void) {
  vi.resetModules();
  kc.instances = [];
  kc.prepare = prepare ? (f) => kc.instances.length === 1 && prepare(f as Fake) : null;
  return { auth: await import('./auth') };
}

const first = () => kc.instances[0] as Fake;

const latest = () => kc.instances[kc.instances.length - 1] as Fake;

function signInFake(fake: Fake, roles: string[] = ['lde-author']) {
  fake.authenticated = true;
  fake.token = 'tok';
  fake.tokenParsed = { name: 'Steven G', realm_access: { roles } };
  fake.init.mockResolvedValue(true);
}

function openPopup(closed = false) {
  const popup = { closed };
  const open = vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window);
  return { popup, open };
}

/** Lets the module's awaits and the popup poll run. */
async function settle(ms = 0) {
  await vi.advanceTimersByTimeAsync(ms);
}

beforeEach(() => {
  localStorage.clear();
  kc.prepare = null;
  bus.channels = [];
  vi.stubGlobal('BroadcastChannel', FakeChannel);
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('auth service', () => {
  test('takes the Keycloak URL, realm and client from the settings', async () => {
    const { auth } = await load();
    await auth.initAuth();
    expect(kc.config).toEqual({
      url: 'http://localhost:8080',
      realm: 'ronl',
      clientId: 'linked-data-explorer',
    });
  });

  test('another realm and client in the settings are used as they are', async () => {
    const configured = window.__LDE_CONFIG__;
    window.__LDE_CONFIG__ = {
      ...configured!,
      keycloakUrl: 'https://kc.example',
      keycloakRealm: 'other',
      keycloakClientId: 'other-explorer',
    };
    try {
      const { auth } = await load();
      await auth.initAuth();
    } finally {
      window.__LDE_CONFIG__ = configured;
    }
    expect(kc.config).toEqual({
      url: 'https://kc.example',
      realm: 'other',
      clientId: 'other-explorer',
    });
  });

  test('importing it without the settings does not throw; nothing is created until used', async () => {
    const configured = window.__LDE_CONFIG__;
    delete window.__LDE_CONFIG__;
    try {
      const { auth } = await load();
      expect(kc.instances).toHaveLength(0);
      await expect(auth.authHeaders()).resolves.toEqual({});
      expect(auth.getAuthState()).toMatchObject({ ready: false });
    } finally {
      window.__LDE_CONFIG__ = configured;
    }
  });

  test('signing in before the load check finished creates the instance it needs', async () => {
    const { auth } = await load();
    vi.spyOn(window, 'open').mockReturnValue(null);
    await auth.signIn('medewerker');
    expect(kc.instances).toHaveLength(1);
    expect(first().login).toHaveBeenCalled();
  });

  test('signing out before the load check finished creates the instance it needs', async () => {
    const { auth } = await load();
    vi.spyOn(window, 'open').mockReturnValue(null);
    await auth.signOut();
    expect(kc.instances).toHaveLength(1);
    expect(first().logout).toHaveBeenCalled();
  });

  test('a visitor who never signed in is not sent to Keycloak on load', async () => {
    const { auth } = await load();
    await auth.initAuth();
    const fake = first();
    const options = fake.init.mock.calls[0][0];
    expect(options).toMatchObject({ pkceMethod: 'S256', checkLoginIframe: false });
    expect(options.onLoad).toBeUndefined();
    expect(auth.getAuthState()).toMatchObject({ ready: true, signedIn: false, isAuthor: false });
  });

  test('someone who signed in before gets a silent check-sso in a hidden frame on load', async () => {
    localStorage.setItem('lde.auth.wasSignedIn', '1');
    const { auth } = await load(signInFake);
    await auth.initAuth();
    const fake = first();
    expect(fake.init).toHaveBeenCalledWith(
      expect.objectContaining({ onLoad: 'check-sso', silentCheckSsoRedirectUri: SILENT })
    );
    expect(auth.getAuthState()).toEqual({
      ready: true,
      signedIn: true,
      isAuthor: true,
      name: 'Steven G',
    });
  });

  test('isAuthor follows the realm role lde-author', async () => {
    localStorage.setItem('lde.auth.wasSignedIn', '1');
    const { auth } = await load((f) => signInFake(f, ['pa-author']));
    await auth.initAuth();
    expect(auth.getAuthState()).toMatchObject({ signedIn: true, isAuthor: false });
  });

  test('"Medewerker" opens the employee password page in a popup; the page stays', async () => {
    const { auth } = await load();
    await auth.initAuth();
    const fake = first();
    const { open } = openPopup();
    void auth.signIn('medewerker');
    expect(fake.createLoginUrl).toHaveBeenCalledWith({
      redirectUri: CALLBACK,
      loginHint: '__medewerker__',
    });
    expect(open).toHaveBeenCalledWith(
      'https://kc.example/login',
      'lde-sign-in',
      expect.any(String)
    );
    expect(fake.login).not.toHaveBeenCalled();
  });

  test('the popup opens in the middle of the browser window', async () => {
    const { auth } = await load();
    await auth.initAuth();
    vi.stubGlobal('screenX', -1920);
    vi.stubGlobal('screenY', 100);
    vi.stubGlobal('outerWidth', 1600);
    vi.stubGlobal('outerHeight', 1000);
    const { open } = openPopup();
    void auth.signIn('medewerker');
    // 520x720 centred on a window at (-1920, 100), 1600x1000 — on a monitor
    // left of the main one, so negative coordinates must survive.
    expect(open.mock.calls[0][2]).toBe('popup,width=520,height=720,left=-1380,top=240');
  });

  test('"Flevoland-account" goes straight to Entra, in the popup', async () => {
    const { auth } = await load();
    await auth.initAuth();
    const fake = first();
    openPopup();
    void auth.signIn('flevoland');
    expect(fake.createLoginUrl).toHaveBeenCalledWith({
      redirectUri: CALLBACK,
      idpHint: 'entra-flevoland',
    });
  });

  test('when the popup reports back, the session is picked up without a reload', async () => {
    const { auth } = await load();
    await auth.initAuth();
    openPopup();
    const listener = vi.fn();
    auth.subscribe(listener);
    kc.prepare = (f) => signInFake(f as Fake);

    const done = auth.signIn('medewerker');
    bus.post('lde-auth', 'done');
    await done;

    expect(latest().init).toHaveBeenCalledWith(
      expect.objectContaining({ onLoad: 'check-sso', silentCheckSsoRedirectUri: SILENT })
    );
    expect(auth.getAuthState()).toMatchObject({ signedIn: true, isAuthor: true, name: 'Steven G' });
    expect(listener).toHaveBeenCalled();
    expect(localStorage.getItem('lde.auth.wasSignedIn')).toBe('1');
  });

  test('the session is also checked when the popup closes without reporting', async () => {
    const { auth } = await load();
    await auth.initAuth();
    const { popup } = openPopup();
    kc.prepare = (f) => signInFake(f as Fake);

    const done = auth.signIn('medewerker');
    popup.closed = true;
    await settle(1000);
    await done;

    expect(auth.getAuthState()).toMatchObject({ signedIn: true });
  });

  test('a report arriving just after the poll saw the popup close starts no second check (#332 M-10)', async () => {
    const { auth } = await load();
    await auth.initAuth();
    const { popup } = openPopup();
    kc.prepare = (f) => signInFake(f as Fake);

    const done = auth.signIn('medewerker');
    popup.closed = true;
    await settle(500);
    await done;
    // One instance on load, one for the session check after the popup.
    expect(kc.instances).toHaveLength(2);

    // The callback page's message lands after the poll already finished the
    // wait; it is this tab's own sign-in, already picked up.
    bus.post('lde-auth', 'done');
    await settle();
    expect(kc.instances).toHaveLength(2);

    // Later messages are another tab's sign-in or sign-out, and are checked.
    await settle(1500);
    bus.post('lde-auth', 'done');
    await settle();
    expect(kc.instances).toHaveLength(3);
  });

  test('a popup closed without signing in leaves the user signed out', async () => {
    const { auth } = await load();
    await auth.initAuth();
    const { popup } = openPopup();

    const done = auth.signIn('medewerker');
    popup.closed = true;
    await settle(1000);
    await done;

    expect(auth.getAuthState()).toMatchObject({ signedIn: false });
    expect(localStorage.getItem('lde.auth.wasSignedIn')).toBeNull();
  });

  test('a blocked popup falls back to the full-page sign-in', async () => {
    const { auth } = await load();
    await auth.initAuth();
    const fake = first();
    vi.spyOn(window, 'open').mockReturnValue(null);
    await auth.signIn('medewerker');
    expect(fake.login).toHaveBeenCalledWith(
      expect.objectContaining({ loginHint: '__medewerker__', redirectUri: window.location.href })
    );
    expect(localStorage.getItem('lde.auth.wasSignedIn')).toBe('1');
  });

  test('a sign-in in another tab reaches this one', async () => {
    const { auth } = await load();
    await auth.initAuth();
    kc.prepare = (f) => signInFake(f as Fake);
    bus.post('lde-auth', 'done');
    await settle();
    expect(auth.getAuthState()).toMatchObject({ signedIn: true });
  });

  test('signing out ends the session in a popup and stays on the page', async () => {
    localStorage.setItem('lde.auth.wasSignedIn', '1');
    const { auth } = await load(signInFake);
    await auth.initAuth();
    const fake = first();
    const { open } = openPopup();

    await auth.signOut();

    expect(fake.createLogoutUrl).toHaveBeenCalledWith({ redirectUri: CALLBACK });
    expect(open).toHaveBeenCalledWith(
      'https://kc.example/logout',
      'lde-sign-in',
      expect.any(String)
    );
    expect(fake.logout).not.toHaveBeenCalled();
    expect(auth.getAuthState()).toMatchObject({ signedIn: false, isAuthor: false });
    expect(localStorage.getItem('lde.auth.wasSignedIn')).toBeNull();
  });

  test('a blocked popup on sign-out falls back to the full-page sign-out', async () => {
    localStorage.setItem('lde.auth.wasSignedIn', '1');
    const { auth } = await load(signInFake);
    await auth.initAuth();
    const fake = first();
    vi.spyOn(window, 'open').mockReturnValue(null);
    await auth.signOut();
    expect(fake.logout).toHaveBeenCalledWith({ redirectUri: window.location.origin });
    expect(localStorage.getItem('lde.auth.wasSignedIn')).toBeNull();
  });

  test('authHeaders is empty when signed out', async () => {
    const { auth } = await load();
    await auth.initAuth();
    await expect(auth.authHeaders()).resolves.toEqual({});
  });

  test('authHeaders refreshes the token and sends it as Bearer', async () => {
    localStorage.setItem('lde.auth.wasSignedIn', '1');
    const { auth } = await load(signInFake);
    await auth.initAuth();
    const fake = first();
    await expect(auth.authHeaders()).resolves.toEqual({ Authorization: 'Bearer tok' });
    expect(fake.updateToken).toHaveBeenCalledWith(30);
  });

  test('authHeaders uses the session picked up after a popup sign-in', async () => {
    const { auth } = await load();
    await auth.initAuth();
    openPopup();
    kc.prepare = (f) => {
      signInFake(f as Fake);
      (f as Fake).token = 'fresh';
    };
    const done = auth.signIn('medewerker');
    bus.post('lde-auth', 'done');
    await done;
    await expect(auth.authHeaders()).resolves.toEqual({ Authorization: 'Bearer fresh' });
  });

  test('a failed refresh signs the user out and sends no header', async () => {
    localStorage.setItem('lde.auth.wasSignedIn', '1');
    const { auth } = await load(signInFake);
    await auth.initAuth();
    const fake = first();
    const listener = vi.fn();
    auth.subscribe(listener);
    fake.updateToken.mockRejectedValue(new Error('expired'));

    await expect(auth.authHeaders()).resolves.toEqual({});
    expect(auth.getAuthState()).toMatchObject({ signedIn: false, isAuthor: false });
    expect(listener).toHaveBeenCalled();
  });

  test('a failing Keycloak on load leaves the app usable, signed out', async () => {
    localStorage.setItem('lde.auth.wasSignedIn', '1');
    const { auth } = await load((f) => f.init.mockRejectedValue(new Error('unreachable')));
    await auth.initAuth();
    expect(auth.getAuthState()).toMatchObject({ ready: true, signedIn: false });
  });
});

describe('auth service — the remaining branches', () => {
  test('without a name in the token, the username is shown', async () => {
    localStorage.setItem('lde.auth.wasSignedIn', '1');
    const { auth } = await load((f) => {
      signInFake(f);
      f.tokenParsed = { preferred_username: 'jdoe' };
    });
    await auth.initAuth();
    expect(auth.getAuthState()).toEqual({
      ready: true,
      signedIn: true,
      isAuthor: false,
      name: 'jdoe',
    });
  });

  test('a token without name or claims still signs in, nameless', async () => {
    localStorage.setItem('lde.auth.wasSignedIn', '1');
    const { auth } = await load((f) => {
      signInFake(f);
      f.tokenParsed = undefined;
    });
    await auth.initAuth();
    expect(auth.getAuthState()).toEqual({ ready: true, signedIn: true, isAuthor: false });
  });

  test('without a token after the refresh, no header is sent', async () => {
    localStorage.setItem('lde.auth.wasSignedIn', '1');
    const { auth } = await load(signInFake);
    await auth.initAuth();
    const fake = first();
    fake.token = undefined;
    await expect(auth.authHeaders()).resolves.toEqual({});
  });

  test('without BroadcastChannel, it still loads', async () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    const { auth } = await load();
    await auth.initAuth();
    expect(auth.getAuthState()).toMatchObject({ ready: true, signedIn: false });
  });

  test('with storage unavailable, it still works, signed out on load', async () => {
    const { auth } = await load();
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    await auth.initAuth();
    const fake = first();
    expect(fake.init.mock.calls[0][0].onLoad).toBeUndefined();
    vi.spyOn(window, 'open').mockReturnValue(null);
    await auth.signIn('medewerker');
    expect(fake.login).toHaveBeenCalled();
  });
});
