import { at, expect, friend, test } from './app';

// 長く開いていても、居場所と人数が実際とずれたままにならないこと

test('取りこぼした移動・オフラインと、変わった人数が定期取得で直る', async ({ open }) => {
  const server = {
    friends: [friend('A', at('a')), friend('B', at('a')), friend('C', at('b'))],
    counts: { [at('a')]: 5, [at('b')]: 7, [at('c')]: 9 },
  };
  const app = await open(server);
  await expect.poll(() => app.cards()).toEqual(['World wrld_a 5/40 A,B', 'World wrld_b 7/40 C']);
  // B の移動と C のオフラインは Pipeline で届かない
  server.friends = [friend('A', at('a')), friend('B', at('c'))];
  server.counts[at('a')] = 20;
  await app.advance(6);
  await expect.poll(() => app.cards()).toEqual(['World wrld_a 20/40 A', 'World wrld_c 9/40 B']);
});

test('定期取得は 5 分ごとで、失敗しても表示を保って次の回で直る', async ({ open }) => {
  const server = { friends: [friend('A', at('a'))], fail: {} as { friends?: number } };
  const app = await open(server);
  const before = app.friendFetches;
  await app.advance(16);
  expect(app.friendFetches - before).toBe(3);

  server.fail.friends = 403;
  server.friends = [friend('A', at('b'))];
  await app.advance(5);
  await expect.poll(() => app.cards()).toEqual(['World wrld_a 1/40 A']);
  await expect(app.header).not.toContainText('エラー');
  server.fail.friends = undefined;
  await app.advance(5);
  await expect.poll(() => app.cards()).toEqual(['World wrld_b 1/40 A']);
});

test('隠れている間は取らず、戻ったらすぐ取る', async ({ open }) => {
  const server = { friends: [friend('A', at('a'))] };
  const app = await open(server);
  await app.setHidden(true);
  const before = app.requests.length;
  await app.advance(12);
  expect(app.requests.length).toBe(before);

  server.friends = [friend('A', at('b'))];
  await app.setHidden(false);
  await expect.poll(() => app.cards()).toEqual(['World wrld_b 1/40 A']);
  // すぐに隠して戻しただけでは取り直さない
  const fetches = app.friendFetches;
  await app.setHidden(true);
  await app.setHidden(false);
  expect(app.friendFetches).toBe(fetches);
});

test('一覧の取得中に届いたイベントを、古い一覧で巻き戻さない', async ({ open }) => {
  let armed = false;
  const app = await open({
    friends: [friend('A', at('a')), friend('B', at('a')), friend('C', at('b'))],
    whileFetchingFriends: async () => {
      if (!armed) return;
      armed = false;
      app.move('A', at('c'));
      app.leave('C');
      app.move('D', at('d'), 'friend-online');
      await new Promise(r => setTimeout(r, 200));
    },
  });
  armed = true;
  await app.advance(6);
  expect(armed).toBe(false);
  await expect.poll(() => app.cards()).toEqual(['World wrld_a 1/40 B', 'World wrld_c 1/40 A', 'World wrld_d 1/40 D']);
});

test('直前に届いたイベントを、反映が遅れた一覧で巻き戻さない', async ({ open }) => {
  const server = { friends: [friend('A', at('a')), friend('B', at('a')), friend('C', at('b'))] };
  const app = await open(server);
  await app.advance(4);
  await app.advanceSeconds(45);
  // 定期取得の十数秒前に届く。一覧にはまだ反映されていない
  app.move('A', at('c'));
  app.leave('C');
  await app.settle();
  const before = app.friendFetches;
  await app.advanceSeconds(30);
  expect(app.friendFetches).toBe(before + 1);
  await expect.poll(() => app.cards()).toEqual(['World wrld_a 1/40 B', 'World wrld_c 1/40 A']);
  // 次の回からは一覧に従う
  server.friends = [friend('A', at('d')), friend('B', at('a'))];
  await app.advance(6);
  await expect.poll(() => app.cards()).toEqual(['World wrld_a 1/40 B', 'World wrld_d 1/40 A']);
});

test('再接続したときは、切れる前のイベントより一覧を優先する', async ({ open }) => {
  const server = { friends: [friend('A', at('a'))] };
  const app = await open(server);
  app.move('A', at('b'));
  await app.settle();
  // 切れている間に移動した
  server.friends = [friend('A', at('c'))];
  await app.disconnect();
  await app.advanceSeconds(3);
  await expect.poll(() => app.cards()).toEqual(['World wrld_c 1/40 A']);
});

test('表示に無い人の更新が取得中に届いても、一覧にいるその人を落とさない', async ({ open }) => {
  let fired = false;
  const server = {
    friends: [friend('A', at('a'))],
    whileFetchingFriends: async () => {
      if (fired || server.friends.length < 2) return;
      fired = true;
      app.emit('friend-update', { userId: 'usr_D', user: { displayName: 'D', status: 'busy' } });
      await new Promise(r => setTimeout(r, 200));
    },
  };
  const app = await open(server);
  // D のオンラインは届かない
  server.friends = [friend('A', at('a')), friend('D', at('d'))];
  await app.advance(6);
  expect(fired).toBe(true);
  await expect.poll(() => app.cards()).toEqual(['World wrld_a 1/40 A', 'World wrld_d 1/40 D']);
});

test('ページをまたぐ取得中に人が抜けても、境目の人が消えない', async ({ open }) => {
  const names = Array.from({ length: 150 }, (_, i) => `F${String(i).padStart(3, '0')}`);
  let armed = false;
  const server = {
    friends: names.map(name => friend(name, at('a'))),
    whileFetchingFriends: async (offset: number) => {
      if (!armed || offset !== 0) return;
      armed = false;
      // F000 が抜けて、F100 が取り終えた 1 ページ目の範囲へずれる
      server.friends = server.friends.slice(1);
      app.leave('F000');
      await new Promise(r => setTimeout(r, 200));
    },
  };
  const app = await open(server);
  armed = true;
  await app.advance(6);
  expect(armed).toBe(false);
  await expect.poll(() => app.cards()).toEqual([`World wrld_a 1/40 ${names.slice(1).join(',')}`]);
});

test('人数の取得に失敗しても、次に取得できたら表示が戻る', async ({ open }) => {
  const server = { friends: [friend('A', at('a'))], counts: { [at('a')]: 5 }, fail: {} as { instances?: number } };
  const app = await open(server);
  server.fail.instances = 404;
  await app.advance(1);
  app.move('B', at('a'), 'friend-online');
  await app.advance(1);
  await expect(app.main).toContainText('取得失敗');

  server.fail.instances = undefined;
  server.counts[at('a')] = 6;
  app.move('C', at('a'), 'friend-online');
  await app.advance(1);
  await expect.poll(() => app.cards()).toEqual(['World wrld_a 6/40 A,B,C']);
});

test('ログインが切れたら案内を出して、取得をやめる', async ({ open }) => {
  const server = { friends: [friend('A', at('a'))], fail: {} as { friends?: number } };
  const app = await open(server);
  server.fail.friends = 401;
  await app.advance(6);
  await expect(app.page.locator('.login-required')).toBeVisible();
  const before = app.requests.length;
  await app.advance(12);
  expect(app.requests.length).toBe(before);
});
