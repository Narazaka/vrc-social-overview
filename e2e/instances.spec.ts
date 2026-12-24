import { at, expect, friend, groupAt, test, type App } from './app';

// インスタンスに入れるかどうかの表示と、絞り込み

const card = (app: App, name: string) => app.main.locator('.card', { hasText: `World wrld_${name}` });
const later = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();

const age = (app: App, name: string) => card(app, name).locator('.age');

test('開いたときからあるインスタンスは、少なくともその時間という形で出す', async ({ open }) => {
  // 1 人しかいなくても、いつ立ったかは分からない
  const app = await open({ friends: [friend('A', at('a'))] });
  await expect(age(app, 'a')).toHaveText('⏱0分+');
  await app.advance(10);
  // 表示は 1 分ごとに進むので、1 分程度のずれはある
  await expect(age(app, 'a')).toHaveText(/^⏱(9|10|11)分\+$/);
  await app.advance(82);
  await expect(age(app, 'a')).toHaveText('⏱1.5時間+');
  await expect(age(app, 'a')).toHaveAttribute('title', /前から立っていたかもしれません/);
});

test('フレンドが入ったときにほかに誰もいなければ、立った直後に見つけたものとして区別する', async ({ open }) => {
  const server = { friends: [friend('A', at('a')), friend('B', at('a'))], counts: { [at('c')]: 5 } };
  const app = await open(server);
  server.friends = [friend('A', at('b')), friend('B', at('c'))];
  app.move('A', at('b'));
  app.move('B', at('c'));
  await app.settle();
  await expect(age(app, 'b')).toHaveText('⏱0分');
  await expect(age(app, 'b')).toHaveClass(/recent/);
  // ほかに人がいたほうは、いつ立ったか分からない
  await expect(age(app, 'c')).toHaveText('⏱0分+');
  await expect(age(app, 'c')).not.toHaveClass(/opened/);

  // 目立たせるのは立ったばかりの間だけで、区別は続ける
  await app.advance(40);
  await expect(age(app, 'b')).toHaveText(/^⏱(39|40|41)分$/);
  await expect(age(app, 'b')).toHaveClass(/opened/);
  await expect(age(app, 'b')).not.toHaveClass(/recent/);
});

test('立てた本人が入ったのなら、隠れていた間に人が増えていても、立った直後に見つけたものとする', async ({ open }) => {
  const mine = 'wrld_m:1m~hidden(usr_A)~region(jp)';
  const theirs = 'wrld_t:1t~hidden(usr_other)~region(jp)';
  // 本人のすぐ後に、フレンド以外も入ってきている
  const server = { friends: [friend('A', at('a')), friend('B', at('b'))], counts: { [mine]: 3, [theirs]: 3 } };
  const app = await open(server);
  await app.setHidden(true);
  app.move('A', mine);
  app.move('B', theirs);
  server.friends = [friend('A', mine), friend('B', theirs)];
  await app.advance(10);
  server.counts = { [mine]: 20, [theirs]: 20 };
  await app.setHidden(false);
  await expect(age(app, 'm')).toHaveText(/^⏱(9|10|11)分$/);
  // ほかの人が立てたところへ入ったのなら、いつ立ったかは分からない
  await expect(age(app, 't')).toHaveText(/^⏱(9|10|11)分\+$/);
});

test('立てた本人が、もう人の集まっているところへ戻ってきただけなら区別しない', async ({ open }) => {
  const [few, crowded] = ['wrld_f:1f~friends(usr_A)~region(jp)', 'wrld_g:1g~friends(usr_B)~region(jp)'];
  const app = await open({
    friends: [friend('A', at('a')), friend('B', at('a'))],
    counts: { [few]: 3, [crowded]: 20 },
  });
  app.move('A', few);
  app.move('B', crowded);
  await app.settle();
  await expect(age(app, 'f')).toHaveText('⏱0分');
  await expect(age(app, 'g')).toHaveText('⏱0分+');
});

test('開き直しても、見つけた時刻と区別を引き継ぐ', async ({ open }) => {
  const server = { friends: [friend('A', at('a')), friend('B', at('b'))] };
  const app = await open(server);
  app.move('A', at('c'));
  server.friends = [friend('A', at('c')), friend('B', at('b'))];
  await app.advance(20);
  await app.page.reload();
  await expect(age(app, 'c')).toHaveText(/^⏱(19|20|21)分$/);
  await expect(age(app, 'b')).toHaveText(/^⏱(19|20|21)分\+$/);
});

test('隠れている間もフレンドがいれば記録を続け、見なくなって久しければ数え直す', async ({ open }) => {
  const server = { friends: [friend('A', at('a')), friend('B', at('b'))] };
  const app = await open(server);
  // B がいなくなったあとの b は、続いているか分からない
  app.leave('B');
  server.friends = [friend('A', at('a'))];
  await app.setHidden(true);
  await app.advance(125);
  await app.setHidden(false);
  await expect(age(app, 'a')).toHaveText('⏱2時間+');
  server.friends = [friend('A', at('a')), friend('B', at('b'))];
  app.move('B', at('b'), 'friend-online');
  await app.settle();
  await expect(age(app, 'b')).toHaveText('⏱0分');
});

test('隠れている間も、初めて見つけたインスタンスの人数だけは一度取り、立った直後かを確かめる', async ({ open }) => {
  const server = { friends: [friend('A', at('a')), friend('B', at('a'))], counts: {} as Record<string, number> };
  const app = await open(server);
  await app.setHidden(true);
  app.requests = [];
  app.move('A', at('n'));
  await app.settle();
  // 後から入った人や、もう知っている場所への移動では取らない
  app.move('B', at('n'));
  app.move('A', at('a'));
  app.move('A', at('n'));
  await app.advance(10);
  expect(app.requests.map(decodeURIComponent)).toEqual([`/instances/${at('n')}`]);

  server.friends = [friend('A', at('n')), friend('B', at('n'))];
  server.counts = { [at('n')]: 20 };
  await app.setHidden(false);
  await expect(card(app, 'n').locator('.cap')).toHaveText('20/40');
  await expect(age(app, 'n')).toHaveText(/^⏱(9|10|11)分$/);
});

test('初めて見つけたインスタンスは、画面の外でも一度だけ人数を確かめる', async ({ open }) => {
  const names = Array.from({ length: 60 }, (_, i) => `w${i}`);
  const app = await open({ friends: [...names.map(name => friend(name, at(name))), friend('Z', 'private')] });
  const fetches = (name: string) => app.requests.filter(r => decodeURIComponent(r) === `/instances/${at(name)}`).length;
  // 画面の外にあるものは、普段は取らない
  expect(fetches('w59')).toBe(0);
  app.move('Z', at('z'));
  await app.settle();
  expect(fetches('z')).toBe(1);
  await expect(age(app, 'z')).toHaveText('⏱0分');
});

test('待機列・閉じたこと・年齢制限を出し、無くなれば消す', async ({ open }) => {
  const gated = `${at('d')}~ageGate`;
  const server = {
    friends: [friend('A', at('a')), friend('B', at('b')), friend('C', at('c')), friend('D', gated)],
    details: {
      [at('a')]: { queueSize: 6 },
      [at('b')]: { closedAt: later(-10) },
      [at('c')]: { closedAt: later(60), queueSize: 0 },
    } as Record<string, { queueSize?: number; closedAt?: string | null }>,
  };
  const app = await open(server);
  await expect(card(app, 'a').locator('.queue')).toHaveText('待6');
  await expect(card(app, 'b').locator('.closed')).toHaveText('閉');
  // これから閉じるものは、まだ入れるので出さない
  await expect(app.main.locator('.closed')).toHaveCount(1);
  await expect(card(app, 'c').locator('.queue')).toHaveCount(0);
  await expect(card(app, 'd').locator('.age-gate')).toHaveText('18+');
  await expect(app.main.locator('.age-gate')).toHaveCount(1);

  server.details = {};
  await app.advance(6);
  await expect(app.main.locator('.queue')).toHaveCount(0);
  await expect(app.main.locator('.closed')).toHaveCount(0);
});

test('入れる場所だけに絞ると、満員・待機列あり・閉じた・メンバー限定のものと、ワールドにいない人を隠す', async ({
  open,
}) => {
  const membersOnly = 'wrld_e:1e~group(grp_other)~groupAccessType(members)~region(jp)';
  const server = {
    friends: [
      friend('A', at('a')),
      friend('B', at('b')),
      friend('C', at('c')),
      friend('D', at('d')),
      friend('E', membersOnly),
      friend('P', 'private'),
    ],
    counts: { [at('b')]: 40, [at('c')]: 39 },
    details: { [at('c')]: { queueSize: 1 }, [at('d')]: { closedAt: later(-1) } },
  };
  const app = await open(server);
  expect(await app.cards()).toHaveLength(5);
  // 開いた直後は変化を見せないので、落ち着くまで待つ
  await app.advanceSeconds(3);
  await app.page.getByRole('button', { name: '入れる場所だけ' }).click();
  // 絞り込みで隠れるカードを、いなくなったときのようには見せない
  expect(await app.page.locator('[data-flash]').count()).toBe(0);
  await expect.poll(() => app.cards()).toEqual(['World wrld_a 1/40 A']);
  await expect(app.main).not.toContainText('private');

  // 空きができたら出てくる
  server.counts[at('b')] = 20;
  await app.advance(6);
  await expect.poll(() => app.cards()).toEqual(['World wrld_a 1/40 A', 'World wrld_b 20/40 B']);

  // フレンドタブでも同じように絞る
  await app.tab('フレンド');
  await expect(app.main.locator('.subject .name')).toHaveText(['A', 'B']);
});

test('入れる場所だけに絞るときは、画面の外のインスタンスも確かめる', async ({ open }) => {
  const names = Array.from({ length: 60 }, (_, i) => `w${i}`);
  const app = await open({
    friends: names.map(name => friend(name, at(name))),
    counts: Object.fromEntries(names.slice(1).map(name => [at(name), 40])),
  });
  await app.page.getByRole('button', { name: '入れる場所だけ' }).click();
  await expect.poll(() => app.cards()).toEqual(['World wrld_w0 1/40 w0']);
});

test('お気に入りだけに絞ると、お気に入りのフレンドがいるものだけにする', async ({ open }) => {
  const app = await open({
    friends: [friend('A', at('a')), friend('B', at('a')), friend('C', at('c')), friend('P', 'private')],
    favorites: ['A'],
  });
  await app.page.getByRole('button', { name: 'お気に入りだけ' }).click();
  await expect.poll(() => app.cards()).toEqual(['World wrld_a 1/40 A,B']);
  await expect(app.main).toContainText('private (0)');
  await app.tab('フレンド');
  await expect(app.main.locator('.subject .name')).toHaveText(['A']);
  await expect(app.main).not.toContainText('その他のフレンド');
});

test('グループタブも入れる場所だけに絞れ、全部隠れたらその旨を出す', async ({ open }) => {
  const server = {
    friends: [friend('A', at('a'))],
    groupInstances: [groupAt('g'), groupAt('h')],
    details: { [groupAt('g')]: { queueSize: 3 } } as Record<string, { queueSize?: number }>,
  };
  const app = await open(server);
  await app.tab('グループ');
  await expect(card(app, 'g').locator('.queue')).toHaveText('待3');
  await app.page.getByRole('button', { name: '入れる場所だけ' }).click();
  await expect(card(app, 'g')).toHaveCount(0);
  await expect(card(app, 'h')).toHaveCount(1);

  server.details = { [groupAt('g')]: { queueSize: 3 }, [groupAt('h')]: { queueSize: 1 } };
  await app.page.locator('button.refresh').click();
  await expect(app.main).toContainText('条件に合うインスタンスはありません');
});
