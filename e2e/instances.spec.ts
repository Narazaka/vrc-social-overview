import { at, expect, friend, groupAt, test, type App } from './app';

// インスタンスに入れるかどうかの表示と、絞り込み

const card = (app: App, name: string) => app.main.locator('.card', { hasText: `World wrld_${name}` });
const later = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();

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
  await expect(card(app, 'a').locator('.closing')).toHaveCount(0);
  await expect(card(app, 'b').locator('.closing')).toHaveText('閉');
  await expect(card(app, 'c').locator('.closing')).toHaveText(/^〜\d\d:\d\d$/);
  await expect(card(app, 'c').locator('.queue')).toHaveCount(0);
  await expect(card(app, 'd').locator('.age-gate')).toHaveText('18+');
  await expect(app.main.locator('.age-gate')).toHaveCount(1);

  server.details = {};
  await app.advance(6);
  await expect(app.main.locator('.queue')).toHaveCount(0);
  await expect(app.main.locator('.closing')).toHaveCount(0);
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
