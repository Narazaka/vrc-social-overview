import { test as base, chromium, expect, type BrowserContext, type Page, type WebSocketRoute } from '@playwright/test';

// ビルドした拡張（.output/chrome-mv3）を実際の Chromium に読み込み、VRChat の API と Pipeline だけを模して動かす。
// ページの時計を進められるので、長く開いていないと起きないことも短時間で試せる

export { expect };

// 失敗のさせ方。HTTP のステータスか、応答が返らない（通信できない）
type Failure = number | 'abort';
type Friend = { id: string; displayName: string; location: string; [key: string]: unknown };

// サーバー側の状態。途中で書き換えると、次に取りに来たときから変わる（Pipeline では何も届かない）
export type Server = {
  friends: Friend[];
  // インスタンスの人数。無ければ 1 人
  counts?: Record<string, number>;
  // インスタンスの応答に足す項目（待機列など）
  details?: Record<string, { queueSize?: number; closedAt?: string | null }>;
  // お気に入りのフレンドの名前
  favorites?: string[];
  groupInstances?: string[];
  fail?: { all?: Failure; friends?: Failure; instances?: Failure; groups?: Failure };
  // フレンド一覧の 1 ページの内容を決めてから返すまでの間に行うこと
  whileFetchingFriends?: (offset: number) => Promise<void>;
  // Pipeline を繋がった直後に切り続ける
  dropPipeline?: boolean;
};

export const at = (name: string) => `wrld_${name}:1${name}~region(jp)`;
export const groupAt = (name: string) => `wrld_${name}:1${name}~group(grp_1)~groupAccessType(public)~region(jp)`;
export const friend = (name: string, location: string): Friend => ({
  id: `usr_${name}`,
  displayName: name,
  status: 'active',
  statusDescription: '',
  location,
  platform: 'standalonewindows',
  currentAvatarImageUrl: '',
});

const world = (id: string) => ({
  id,
  name: `World ${id}`,
  authorId: 'usr_author',
  authorName: 'author',
  thumbnailImageUrl: '',
  releaseStatus: 'public',
  capacity: 40,
  tags: ['system_approved'],
});

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
// これだけの間リクエストが無ければ、反映まで終わったとみなす。止まらない不具合があっても先へ進めるよう上限を設ける
const QUIET = 150;
const MAX_SETTLE = 2000;

export class App {
  // 届いたリクエスト（API のパス）
  requests: string[] = [];
  errors: string[] = [];
  private active = 0;
  private sockets: WebSocketRoute[] = [];

  private constructor(
    private context: BrowserContext,
    readonly page: Page,
    private server: Server,
  ) {}

  static async open(extension: string, server: Server) {
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    });
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    const app = new App(context, await context.newPage(), server);
    await app.start(new URL(worker.url()).host);
    return app;
  }

  private async start(extensionId: string) {
    const { page } = this;
    page.on('pageerror', e => this.errors.push(e.message));
    await this.context.route(/^https?:\/\//, async route => {
      const url = new URL(route.request().url());
      const path = url.pathname.replace('/api/1', '');
      this.requests.push(path + url.search);
      this.active++;
      try {
        const reply = await this.reply(path, url.searchParams);
        if (reply === 'abort') await route.abort();
        else
          await route.fulfill({
            status: reply.status,
            contentType: 'application/json',
            headers: { 'access-control-allow-origin': '*' },
            body: JSON.stringify(reply.body),
          });
      } finally {
        this.active--;
      }
    });
    await page.routeWebSocket(/pipeline\.vrchat\.cloud/, ws => {
      this.sockets.push(ws);
      if (this.server.dropPipeline) setTimeout(() => void ws.close(), 20);
    });
    await page.clock.install();
    await page.goto(`chrome-extension://${extensionId}/social.html`);
    await this.tab('インスタンス');
    await expect(page.locator('.live.on')).toBeVisible();
    await this.settle();
  }

  private async reply(path: string, query: URLSearchParams): Promise<'abort' | { status: number; body: unknown }> {
    const { server } = this;
    const ok = (body: unknown) => ({ status: 200, body });
    const failed = (f: Failure) => (f === 'abort' ? f : { status: f, body: {} });
    if (server.fail?.all) return failed(server.fail.all);
    if (path === '/auth/user')
      return ok({ id: 'usr_me', displayName: 'me', friends: server.friends.map(f => f.id), presence: { groups: [] } });
    if (path === '/auth/user/friends') {
      if (server.fail?.friends) return failed(server.fail.friends);
      const offset = Number(query.get('offset'));
      const page = server.friends.slice(offset, offset + 100);
      await server.whileFetchingFriends?.(offset);
      return ok(page);
    }
    if (path === '/users/usr_me/instances/groups') {
      if (server.fail?.groups) return failed(server.fail.groups);
      return ok({
        instances: (server.groupInstances ?? []).map(location => {
          const worldId = location.split(':')[0]!;
          return { location, worldId, userCount: 12, world: world(worldId), ...server.details?.[location] };
        }),
      });
    }
    if (path.startsWith('/instances/')) {
      if (server.fail?.instances) return failed(server.fail.instances);
      const location = decodeURIComponent(path.slice('/instances/'.length));
      return ok({
        userCount: server.counts?.[location] ?? 1,
        world: world(location.split(':')[0]!),
        ...server.details?.[location],
      });
    }
    if (path.startsWith('/worlds/')) return ok(world(path.slice('/worlds/'.length)));
    if (path.startsWith('/groups/')) return ok({ name: 'Group', iconUrl: '' });
    if (path === '/favorite/groups') return ok([{ name: 'group_0', displayName: 'お気に入り 1' }]);
    if (path === '/favorites') {
      const names = Number(query.get('offset')) ? [] : (server.favorites ?? []);
      return ok(names.map(name => ({ favoriteId: `usr_${name}`, tags: ['group_0'] })));
    }
    if (path === '/auth') return ok({ token: 'token' });
    return failed(404);
  }

  // 通信が落ち着いて、結果が画面に反映されるまで待つ
  async settle() {
    const start = Date.now();
    let seen = -1;
    let quietSince = start;
    while (Date.now() - start < MAX_SETTLE && Date.now() - quietSince < QUIET) {
      if (this.active || this.requests.length !== seen) quietSince = Date.now();
      seen = this.requests.length;
      await sleep(20);
    }
  }

  // ページの時計を進める。取得の応答が途中で届くよう 1 分ずつ進める
  async advance(minutes: number) {
    for (let i = 0; i < minutes; i++) await this.advanceSeconds(60);
  }
  async advanceSeconds(seconds: number) {
    await this.page.clock.runFor(seconds * 1000);
    await this.settle();
  }

  // Pipeline のイベントを届ける
  emit(type: string, content: { userId: string; [key: string]: unknown }) {
    this.sockets.at(-1)!.send(JSON.stringify({ type, content: JSON.stringify(content) }));
  }
  move(name: string, location: string, type: 'friend-location' | 'friend-online' = 'friend-location') {
    const user = { displayName: name, status: 'active' };
    this.emit(type, { userId: `usr_${name}`, location, platform: 'standalonewindows', user });
  }
  leave(name: string) {
    this.emit('friend-offline', { userId: `usr_${name}` });
  }
  async disconnect() {
    await this.sockets.at(-1)!.close();
    await this.settle();
  }

  async setHidden(hidden: boolean) {
    await this.page.evaluate(value => {
      Object.defineProperty(document, 'hidden', { value, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
    await this.settle();
  }

  async tab(name: 'フレンド' | 'インスタンス' | 'グループ') {
    await this.page.getByRole('button', { name, exact: true }).click();
    await this.settle();
  }

  // インスタンスタブの各カードを「ワールド名 人数/定員 メンバー」で返す
  async cards() {
    const cards = await this.page.locator('main > .grid .card').evaluateAll(els =>
      els.map(el =>
        [
          el.querySelector('.title')?.firstChild?.textContent,
          el.querySelector('.cap')?.textContent?.trim(),
          [...el.querySelectorAll('.members .member > span:last-child')]
            .map(e => e.textContent)
            .sort()
            .join(','),
        ].join(' '),
      ),
    );
    return cards.sort();
  }

  get header() {
    return this.page.locator('header');
  }
  get main() {
    return this.page.locator('main');
  }

  // 条件に合うリクエストの数
  count(pattern: RegExp) {
    return this.requests.filter(r => pattern.test(r)).length;
  }
  // フレンド一覧を取り始めた回数
  get friendFetches() {
    return this.count(/^\/auth\/user\/friends\?.*offset=0$/);
  }
  get groupFetches() {
    return this.count(/instances\/groups$/);
  }

  close() {
    return this.context.close();
  }
}

export const test = base.extend<{ open: (server: Server) => Promise<App> }>({
  // eslint-disable-next-line no-empty-pattern
  open: async ({}, use, info) => {
    const apps: App[] = [];
    await use(async server => {
      const app = await App.open(`${info.project.testDir}/../.output/chrome-mv3`, server);
      apps.push(app);
      return app;
    });
    for (const app of apps) {
      await app.close();
      expect(app.errors, 'ページで起きたエラー').toEqual([]);
    }
  },
});
