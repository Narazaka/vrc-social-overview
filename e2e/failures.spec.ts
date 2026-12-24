import { at, expect, friend, groupAt, test, type App, type Server } from './app';

// 通信が失敗し続けても、VRChat の API を短い間隔で叩き続けないこと

const setup = (): Server => ({ friends: [friend('A', at('a')), friend('B', at('b'))], groupInstances: [groupAt('g')] });

// 同じ URL への回数の最多
const mostRepeated = (app: App) =>
  Math.max(
    0,
    ...Map.groupBy(app.requests, r => r)
      .values()
      .map(rs => rs.length),
  );

for (const failure of [403, 500, 'abort'] as const)
  test(`全部の API が失敗し続けても、同じものを詰めて取り直さない（${failure}）`, async ({ open }) => {
    const server = setup();
    const app = await open(server);
    await app.tab('グループ');
    server.fail = { all: failure };
    app.requests = [];
    // 失敗している間に、取得のきっかけになることを一通り起こす
    await app.page.locator('button.refresh').click();
    app.move('A', at('c'));
    app.move('C', at('d'), 'friend-online');
    const { page } = app;
    for (const [tab, target] of [
      ['フレンド', '.subject'],
      ['インスタンス', '.card .head'],
      ['グループ', '.group-title'],
    ] as const) {
      await app.tab(tab);
      await app.main.locator(target).first().click();
      await app.settle();
      await page.locator('.drawer-close').click();
    }
    await page.waitForTimeout(1000);
    // 更新ボタンとタブの開き直しで取る分まで
    expect(mostRepeated(app)).toBeLessThanOrEqual(4);

    // 放っておいても 1 分に 1 回程度まで（500 番台は 1 回の取得の中で間を空けて 4 回まで試す）
    app.requests = [];
    await app.advance(10);
    expect(mostRepeated(app)).toBeLessThanOrEqual(failure === 500 ? 40 : 12);
  });

test('Pipeline が繋がった直後に切れ続けても、一覧を詰めて取り直さない', async ({ open }) => {
  const server = setup();
  const app = await open(server);
  server.dropPipeline = true;
  const before = app.friendFetches;
  await app.disconnect();
  // 切れてから繋ぎ直すまでを何度も繰り返せるよう、細かく 2 分進める
  for (let i = 0; i < 60; i++) {
    await app.page.clock.runFor(2000);
    await app.page.waitForTimeout(50);
  }
  expect(app.friendFetches - before).toBeLessThanOrEqual(8);

  server.dropPipeline = false;
  await app.advance(2);
  await expect(app.page.locator('.live.on')).toBeVisible();
});
