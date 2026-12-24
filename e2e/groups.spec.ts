import { at, expect, friend, groupAt, test, type Server } from './app';

const setup = (fail: Server['fail'] = {}) => ({
  friends: [friend('A', at('a'))],
  groupInstances: [groupAt('g')],
  fail,
});

for (const failure of [403, 'abort'] as const)
  test(`取得に失敗しても、間を置かずに取り直し続けない（${failure}）`, async ({ open }) => {
    const app = await open(setup({ groups: failure }));
    await app.tab('グループ');
    await app.page.waitForTimeout(1000);
    expect(app.groupFetches).toBe(1);
  });

test('最初の取得に失敗したらグループタブに出し、自動の取り直しで消える', async ({ open }) => {
  const server = setup({ groups: 403 });
  const app = await open(server);
  await app.tab('グループ');
  await expect(app.main).toContainText('取得に失敗しました');
  await expect(app.main).not.toContainText('読み込み中');
  await expect(app.main).not.toContainText('インスタンスはありません');
  // 他の表示の妨げにならないよう、ヘッダーには出さない
  await expect(app.header).toContainText('オンライン 1 人');

  server.fail = {};
  await app.advance(2);
  await expect(app.main).toContainText('World wrld_g');
  await expect(app.main).not.toContainText('失敗');
});

test('途中で失敗しても前の一覧を残し、更新ボタンで直る', async ({ open }) => {
  const server = setup();
  const app = await open(server);
  await app.tab('グループ');
  await expect(app.main).toContainText('World wrld_g');

  server.fail = { groups: 403 };
  await app.page.locator('button.refresh').click();
  await expect(app.main).toContainText('取得に失敗しました');
  await expect(app.main).toContainText('World wrld_g');

  server.fail = {};
  await app.page.locator('button.refresh').click();
  await expect(app.main).toContainText('最終更新');
  await expect(app.main).not.toContainText('失敗');
});

test('開いている間は 5 分ごとに取り直す', async ({ open }) => {
  const app = await open(setup());
  await app.tab('グループ');
  expect(app.groupFetches).toBe(1);
  await app.advance(4);
  expect(app.groupFetches).toBe(1);
  await app.advance(3);
  expect(app.groupFetches).toBe(2);
});
