// Discord 机器人账号异常分类器、巡检告警与上下文单元测试
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startMockAGM } from './mock-agm-bin.ts';

const mockAgm = await startMockAGM();
const baseTmp = mkdtempSync(join(tmpdir(), 'agy-bot-'));
process.env.DATA_DIR = baseTmp;
process.env.AGM_BASE_URL = mockAgm.baseUrl;
process.env.AGM_API_KEY = mockAgm.apiKey;
const { accountProblem, maskEmail, tk, ownerMessage, alertPosts, linkOf } = await import('../src/bot.ts');

after(async () => {
  await mockAgm.close();
  rmSync(baseTmp, { recursive: true, force: true });
});

const cred = (o: Record<string, unknown> = {}) => ({ id: 'x', authIndex: '1', type: 'antigravity', email: 'e@x', disabled: false, status: 'active', statusMessage: '', unavailable: false, nextRetryAfter: null, projectId: '', note: '', updatedAt: '', createdAt: '', ...o }) as any;

test('problems: verify, login expired, banned; quota and cooldown are not problems', () => {
  assert.equal(accountProblem({}, cred()), null);
  assert.equal(accountProblem({ quota_err: 'fetchAvailableModels 403: {"error":{"message":"Verify your account to continue."}}' }, cred())?.kind, 'verify');
  assert.equal(accountProblem({}, cred({ status: 'error', statusMessage: 'invalid_grant: Token has been expired or revoked.' }))?.kind, 'auth');
  assert.equal(accountProblem({}, cred({ status: 'error', statusMessage: 'This account has been disabled for violating our Terms of Service' }))?.kind, 'banned');
  assert.equal(accountProblem({}, cred({ status: 'error', statusMessage: '429 RESOURCE_EXHAUSTED quota', nextRetryAfter: new Date(Date.now() + 6e5).toISOString() })), null);
  assert.equal(accountProblem({}, cred({ status: 'error', statusMessage: 'quota exhausted' })), null);
  // disabled by the owner: none of our business; suspended with the owner: same
  assert.equal(accountProblem({ quota_err: 'fetchAvailableModels 403' }, cred({ disabled: true })), null);
  assert.equal(accountProblem({ suspended: 1, quota_err: 'Verify your account' }, cred()), null);
  // disabled by the 403 auto-disable: still reported, and says so
  const p = accountProblem({ auto_disabled_at: 1, auto_disabled_reason: '403 Verify your account to continue' }, cred({ disabled: true }));
  assert.equal(p?.kind, 'verify');
  assert.match(p!.label, /自动停用/);
});

test('helpers', () => {
  assert.equal(maskEmail('alice.demo@example.com'), 'ali***@example.com');
  assert.equal(maskEmail('ab@x.io'), 'a**@x.io');
  assert.equal(tk(9999), '9999');
  assert.equal(tk(12345), '1.2 万');
  assert.equal(tk(3.2e8), '3.20 亿');
});

test('alerts: one message per owner, one mention, truncated under 2000 chars', () => {
  const alice = { discord_id: '123456789012345678', name: 'alice' };
  const items = [{ email: 'abc***@gmail.com', label: '需要验证', hint: '去验证' }, { email: 'def***@gmail.com', label: '登录失效', hint: '重新添加' }];
  const m = ownerMessage(alice, items);
  assert.equal(m.match(/<@123456789012345678>/g)?.length, 1);
  assert.match(m, /2 个号/);
  assert.equal(m.split('\n').length, 3);
  assert.match(m, /abc\*\*\*@gmail\.com.*需要验证.*去验证/);
  assert.match(m, /def\*\*\*@gmail\.com.*登录失效/);
  // no real Discord id: bold name, no mention
  const bob = ownerMessage({ discord_id: 'local:bob', name: 'bob' }, items);
  assert.match(bob, /\*\*bob\*\*/);
  assert.doesNotMatch(bob, /<@/);
  assert.notEqual(bob, m);
  // recoveries combine too
  assert.match(ownerMessage(alice, items, true), /^✅ <@123456789012345678> 你的 2 个号恢复正常了\n· `abc/);
  assert.equal(ownerMessage(alice, items.slice(0, 1)), '⚠️ <@123456789012345678> 你的号 `abc***@gmail.com` **需要验证**\n去验证');
  // truncation
  const many = Array.from({ length: 40 }, (_, i) => ({ email: `u${i}***@gmail.com`, label: '可能被封', hint: 'Google 停用了这个账号，暂时没法用了'.repeat(2) }));
  const t = ownerMessage(alice, many);
  assert.ok(t.length <= 2000, String(t.length));
  const shown = t.split('\n').filter((l) => l.startsWith('· ')).length;
  assert.ok(shown > 5 && shown < 40);
  assert.ok(t.endsWith(`…还有 ${40 - shown} 个号`));
  assert.match(t, /你的 40 个号/);
});

test('alerts: grouped per owner across one run', () => {
  const alice = { discord_id: '123456789012345678', name: 'alice' }, bob = { discord_id: 'local:bob', name: 'bob' };
  const a = (owner_id: number, owner: object, auth_id: string, recovered = false) => ({ owner_id, owner, auth_id, email: auth_id + '***@x.io', label: '登录失效', hint: '重新添加', recovered });
  const posts = alertPosts([a(1, alice, 'a1'), a(2, bob, 'b1'), a(1, alice, 'a2'), a(1, alice, 'a3', true)]);
  assert.equal(posts.length, 3); // alice ✅, alice ⚠️, bob ⚠️
  const [ok, due, b] = posts;
  assert.match(ok.content, /^✅/);
  assert.deepEqual(ok.mention, []);
  assert.deepEqual(ok.authIds, []);
  assert.deepEqual(due.mention, ['123456789012345678']);
  assert.deepEqual(due.authIds, ['a1', 'a2']);
  assert.equal(due.content.match(/<@/g)?.length, 1);
  assert.deepEqual(b.mention, []);
  assert.deepEqual(b.authIds, ['b1']);
  assert.match(b.content, /\*\*bob\*\*/);
});

test('account watch: a flapping "Verify your account" pings once, turns the account off, no recovery spam', async () => {
  const { run, one, setSetting } = await import('../src/db.ts');
  const { checkAccounts } = await import('../src/bot.ts');
  const agm = await import('../src/agm.ts');
  setSetting('bot_channel_id', 'chan'); setSetting('bot_proactive', '1');
  setSetting('discord_bot_token', 'bot-token');
  run("INSERT INTO users(discord_id, name, handle, role, created_at) VALUES('111', 'owner', 'owner', 'user', 0)");
  const uid = Number(one("SELECT id FROM users WHERE discord_id = '111'")!.id);
  const imp = await agm.importRefreshToken(uid, '1//rt_flappy_acc_1234567890123456');
  const accId = imp.account!;
  const patchAcc = (p: Record<string, unknown>) => {
    mockAgm.patchAccount(accId, p);
    agm.invalidateAgmCache();
  };
  patchAcc({
    status: 'error',
    validation_blocked: true,
    validation_blocked_reason: '403 {"error":{"code":403,"message":"Verify your account to continue.","status":"PERMISSION_DENIED"}}',
  });

  const posts: string[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: any, init: any = {}) => {
    const u = String(url);
    if (u.includes('discord.com')) { posts.push(JSON.parse(init.body).content); return new Response('{"id":"1"}', { status: 200, headers: { 'content-type': 'application/json' } }); }
    return real(url, init);
  }) as typeof fetch;
  const age = (ms: number) => run('UPDATE bot_alerts SET since = since - ?, notified_at = notified_at - ?, cleared_at = cleared_at - ?', ms, ms, ms);
  const tick = async () => { agm.invalidateAgmCache(); await checkAccounts(); };
  try {
    await tick(); // 检测到 403 验证异常：立即自动停用并进入宽限期
    const afterFirst = mockAgm.state.accounts.get(accId)!;
    assert.equal(afterFirst.disabled, true);
    assert.equal(posts.length, 0);
    age(11 * 60e3); await tick(); // 宽限期满：通知一次
    assert.equal(posts.length, 1);
    assert.match(posts[0], /需要验证/);
    for (let i = 0; i < 3; i++) { age(60 * 60e3); await tick(); }
    assert.equal(posts.length, 1); // 不重复刷屏
    // 手动重开但仍处于验证阻断 -> 当天不重复艾特
    run('UPDATE accounts SET auto_disabled_at = NULL WHERE auth_id = ?', accId);
    patchAcc({ disabled: false, proxy_disabled: false, validation_blocked: false, status: 'active', status_message: '' });
    await tick();
    patchAcc({ validation_blocked: true, status: 'error' });
    await tick(); age(11 * 60e3); await tick();
    assert.equal(posts.length, 1, posts.join('\n---\n'));
    // 彻底恢复正常满 30 分钟 -> 发一条 ✅ 恢复提示（不 @）
    run('UPDATE accounts SET auto_disabled_at = NULL WHERE auth_id = ?', accId);
    patchAcc({ disabled: false, proxy_disabled: false, validation_blocked: false, status: 'active', status_message: '' });
    await tick(); age(10 * 60e3); await tick();
    assert.equal(posts.length, 1);
    age(31 * 60e3); await tick();
    assert.equal(posts.length, 2);
    assert.doesNotMatch(posts[1], /<@/);
    age(60 * 60e3); await tick();
    assert.equal(posts.length, 2);
  } finally { globalThis.fetch = real; }
});

test('/免打扰 users are never mentioned in alerts', async () => {
  const { run } = await import('../src/db.ts');
  run("INSERT INTO users(discord_id, name, handle, role, created_at, bot_quiet) VALUES('222333444', 'quiet', 'quiet', 'user', 0, 1)");
  const o = { discord_id: '222333444', name: 'quiet' };
  const [p] = alertPosts([{ owner_id: 9, owner: o, auth_id: 'q1', email: 'q***@x', label: '需要验证', hint: 'h' }]);
  assert.deepEqual(p.mention, []);
  assert.ok(!p.content.includes('<@'), p.content);
  assert.match(p.content, /quiet/);
});

test('usage watch: 3 failures in a row and a 500k+ input @ the caller once, with the reason', async () => {
  const { run, one, setSetting } = await import('../src/db.ts');
  const { watchUsage } = await import('../src/bot.ts');
  setSetting('bot_channel_id', 'chan'); setSetting('discord_bot_token', 'bot-token');
  run("INSERT INTO users(discord_id, name, handle, role, created_at) VALUES('555666777', 'streaky', 'streaky', 'user', 0)");
  const uid = one("SELECT id FROM users WHERE discord_id = '555666777'")!.id;
  const add = (ago: number, result: string, status: number, reason: string | null, inTok: number | null = null, inEst: number | null = null) =>
    run(`INSERT INTO usage(ts, user_id, key_id, pool, model, path, status, result, reason, latency_ms, in_tok, in_est) VALUES(?,?,1,'shared','gemini-3-flash','/v1/chat/completions',?,?,?,1,?,?)`,
      Date.now() - ago, uid, status, result, reason, inTok, inEst);
  const posts: { content: string; users: string[] }[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: any, init: any = {}) => {
    if (String(url).includes('discord.com')) { const b = JSON.parse(init.body); posts.push({ content: b.content, users: b.allowed_mentions.users }); return new Response('{"id":"1"}', { status: 200 }); }
    return real(url, init);
  }) as typeof fetch;
  try {
    setSetting('bot_watch_ts', String(Date.now() - 10 * 60e3));
    add(9 * 60e3, 'ok', 200, null);
    add(8 * 60e3, 'client', 400, '预填充（最后一条是 AI 消息）不支持');
    add(7 * 60e3, 'client', 499, '客户端断开');                    // not counted
    add(6 * 60e3, 'client', 400, '预填充（最后一条是 AI 消息）不支持');
    add(5 * 60e3, 'quota', 429, null, null, 620000);                // failed, but the estimate shows a huge input
    await watchUsage();
    assert.equal(posts.length, 2, JSON.stringify(posts));
    const big = posts.find((p) => p.content.includes('📏'))!, err = posts.find((p) => p.content.includes('🚨'))!;
    assert.match(big.content, /62 万 Token/);
    assert.match(err.content, /连续 \*\*3\*\* 次请求失败/);
    assert.match(err.content, /预填充.*（2 次）/);
    assert.match(err.content, /额度用完/);
    assert.deepEqual(err.users, ['555666777']);
    // same streak continues: quiet until 3 more failures, then told again
    add(4 * 60e3, 'client', 400, '预填充（最后一条是 AI 消息）不支持');
    await watchUsage();
    assert.equal(posts.length, 2);
    setSetting('bot_watch_ts', String(Date.now() - 4 * 60e3));
    add(3.5 * 60e3, 'client', 400, 'x'); add(3.2 * 60e3, 'client', 400, 'x');
    await watchUsage();
    assert.equal(posts.length, 3, JSON.stringify(posts));
    assert.match(posts[2].content, /连续 \*\*6\*\* 次/);
    // every huge input is reported, no cooldown
    setSetting('bot_watch_ts', String(Date.now() - 3 * 60e3));
    add(2.5 * 60e3, 'ok', 200, null, 700000);
    await watchUsage();
    assert.ok(posts.at(-1)!.content.includes('📏'), JSON.stringify(posts.at(-1)));
    // admin switch off: still told, by name, nobody pinged
    setSetting('bot_mentions', '0');
    setSetting('bot_watch_ts', String(Date.now() - 2.3 * 60e3));
    add(2 * 60e3, 'ok', 200, null, 700000);
    await watchUsage();
    assert.deepEqual(posts.at(-1)!.users, []);
    assert.ok(!posts.at(-1)!.content.includes('<@') && posts.at(-1)!.content.includes('**streaky**'), JSON.stringify(posts.at(-1)));
  } finally { globalThis.fetch = real; setSetting('bot_mentions', '1'); }
});

test('usage watch: 个人中心输入上限拦截不刷屏，超长输入（50万+）提示调用者', async () => {
  const { run, one, setSetting } = await import('../src/db.ts');
  const { watchUsage } = await import('../src/bot.ts');
  run("INSERT INTO users(discord_id, name, handle, role, created_at, bot_quiet) VALUES('888999000', 'capped', 'capped', 'user', 0, 0)");
  const uid = one("SELECT id FROM users WHERE discord_id = '888999000'")!.id;
  run(`INSERT INTO usage(ts, user_id, key_id, pool, model, path, status, result, reason, latency_ms, in_est) VALUES(?,?,1,'private','m','/v1/chat/completions',400,'input_limit','输入过限：这次输入约 62 万 Token，超过了你设置的上限 50 万。',1,620000)`, Date.now() - 3 * 60e3, uid);
  setSetting('bot_watch_ts', String(Date.now() - 5 * 60e3));
  const posts: { content: string; users: string[] }[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: any, init: any = {}) => {
    if (String(url).includes('discord.com')) { const b = JSON.parse(init.body); posts.push({ content: b.content, users: b.allowed_mentions.users }); return new Response('{"id":"1"}', { status: 200 }); }
    return real(url, init);
  }) as typeof fetch;
  try {
    await watchUsage();
    const mine = posts.filter((p) => p.content.includes('<@888999000>'));
    assert.equal(mine.length, 1, JSON.stringify(posts));
    assert.match(mine[0].content, /62 万 Token/);
  } finally { globalThis.fetch = real; }
});

test('bot chat context: own request list, everyone in the rankings, names instead of mentions', async () => {
  const { run, one } = await import('../src/db.ts');
  const { chatContext } = await import('../src/botchat.ts');
  run("INSERT INTO users(discord_id, name, handle, role, created_at) VALUES('121212121', 'asker', 'asker', 'user', 0)");
  run("INSERT INTO users(discord_id, name, handle, role, created_at) VALUES('343434343', 'other', 'other', 'user', 0)");
  const a = one("SELECT id FROM users WHERE discord_id = '121212121'")!.id, o = one("SELECT id FROM users WHERE discord_id = '343434343'")!.id;
  const add = (uid: number, reason: string) => run(`INSERT INTO usage(ts, user_id, key_id, pool, model, path, status, result, reason, latency_ms) VALUES(?,?,1,'shared','gemini-3-flash','/v1/chat/completions',400,'client',?,1)`, Date.now(), uid, reason);
  add(a, 'MINE-预填充'); add(o, 'OTHER-SECRET');
  const ctx = chatContext('121212121');
  assert.match(ctx, /MINE-预填充/);
  const own = ctx.split('\n\n')[0];                     // the asker's request list: theirs only
  assert.match(own, /MINE-预填充/);
  assert.ok(!own.includes('OTHER-SECRET'));
  assert.match(ctx, /other：.*失败 1 次/);                  // rankings name everyone with their failures
  assert.match(ctx, /全站历史[^]*other：[^\n]*\n   分模型：gemini-3-flash 1 次/);   // all-time: each user's split by model
  assert.ok(!/<@\d+>/.test(ctx));
  assert.match(chatContext('999'), /还没登录过/);
});

test('bot chat context: another bot\'s Tools token_stats.db is summarised by model', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { chatContext } = await import('../src/botchat.ts');
  const path = join(process.env.DATA_DIR!, 'other-token_stats.db');
  const d = new DatabaseSync(path);
  d.exec('CREATE TABLE token_usage (id INTEGER PRIMARY KEY, timestamp INTEGER, account_email TEXT, model TEXT, input_tokens INTEGER, output_tokens INTEGER, cached_tokens INTEGER, total_tokens INTEGER)');
  const t = Math.floor(Date.now() / 1000);
  d.prepare('INSERT INTO token_usage(timestamp, account_email, model, input_tokens, output_tokens, cached_tokens, total_tokens) VALUES(?,?,?,?,?,?,?)').run(t - 60, 'x@y', 'gemini-4-argon', 90000, 10000, 0, 100000);
  d.prepare('INSERT INTO token_usage(timestamp, account_email, model, input_tokens, output_tokens, cached_tokens, total_tokens) VALUES(?,?,?,?,?,?,?)').run(t - 30 * 86400, 'x@y', 'gemini-3-flash', 1, 1, 0, 2);
  d.close();
  process.env.OTHER_BOT_NAME = 'BotB'; process.env.OTHER_BOT_DB = path;
  try {
    const ctx = chatContext('nobody');
    assert.match(ctx, /【BotB】/);
    assert.match(ctx, /过去 24 小时：1 次请求.*gemini-4-argon 1 次/);
    assert.match(ctx, /全部：2 次请求/);
    assert.ok(!ctx.includes('x@y'));
  } finally { delete process.env.OTHER_BOT_NAME; delete process.env.OTHER_BOT_DB; }
});

test('bot chat site context: 纯小锅饭说明、提问人自己的打码邮箱与站内公告', async () => {
  const { run, one, now } = await import('../src/db.ts');
  const { siteContext } = await import('../src/botchat.ts');
  const agm = await import('../src/agm.ts');
  run("INSERT INTO users(discord_id, name, handle, role, created_at) VALUES('565656565', 'owner2', 'owner2', 'user', 0)");
  const uid = Number(one("SELECT id FROM users WHERE discord_id = '565656565'")!.id);
  await agm.uploadCredentialJson(uid, 'own2.json', { type: 'antigravity', email: 'longname@gmail.com', refresh_token: '1//rt_longname_1234567890123456' });
  run("INSERT INTO announcements(title, body, created_at, updated_at) VALUES('输入上限上线', '个人中心可以设', ?, ?)", now(), now());
  const ctx = await siteContext('565656565');
  assert.match(ctx, /纯小锅饭模式/);
  assert.match(ctx, /lon\*\*\*@example\.com/);
  assert.ok(!ctx.includes('longname@'));
  assert.match(ctx, /输入上限上线/);
});

test('knowledge base: html to text, retrieval picks the matching chunk, tavern guide uses the site url', async () => {
  const { kbAdd, kbSearch, htmlText, tavernGuide } = await import('../src/kb.ts');
  const h = htmlText('<html><head><title>Chat Completions</title><script>x()</script></head><body><nav>menu</nav><main><h2>Prefill</h2><p>Assistant Prefill &amp; Gemini</p></main></body></html>');
  assert.equal(h.title, 'Chat Completions');
  assert.match(h.text, /## Prefill/);
  assert.ok(!h.text.includes('menu') && !h.text.includes('x()'));
  kbAdd('世界书', '世界书（World Info）按关键词触发，把设定插进上下文。', null);
  kbAdd('连接', '在 API 连接里选择 Chat Completion，来源选 Custom (OpenAI-compatible)。', null);
  const k = kbSearch('世界书怎么触发');
  assert.match(k, /《世界书》/);
  assert.ok(!k.includes('《连接》'));
  assert.match(tavernGuide(), /\/v1/);
});

test('request diagnosis: digest shows prefill, sizes, params and trimmed content', async () => {
  const { digestBody } = await import('../src/reqdiag.ts');
  const body = JSON.stringify({ model: 'gemini-3-flash', stream: true, max_tokens: 300, temperature: 1.2,
    messages: [{ role: 'system', content: 'SYS-HEAD ' + '设定'.repeat(3000) + ' SYS-TAIL' }, { role: 'user', content: '你好' }, { role: 'assistant', content: '好的，我继续写：' }] });
  const d = digestBody(body);
  assert.match(d, /max_tokens=300/);
  assert.match(d, /temperature=1.2/);
  assert.match(d, /最后一条是 assistant（= 预填充/);
  assert.match(d, /SYS-HEAD/);
  assert.match(d, /SYS-TAIL/);
  assert.match(d, /中间省略/);
  assert.match(d, /【第 2 条 · assistant】\n好的，我继续写：/);
  const g = digestBody(JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'hi' }] }, { role: 'model', parts: [{ text: 'yo' }] }], systemInstruction: { parts: [{ text: 'S' }] } }));
  assert.match(g, /2 条消息/);
  assert.match(g, /最后一条是 assistant/);
});

test('long bot answers are split at line breaks under 2000 characters', async () => {
  const { splitMessage } = await import('../src/botchat.ts');
  const t = Array.from({ length: 60 }, (_, i) => `第 ${i} 行` + '字'.repeat(60)).join('\n');
  const p = splitMessage(t);
  assert.ok(p.length >= 2 && p.length <= 3);
  assert.ok(p.every((x) => x.length <= 1900));
  assert.ok(p[1].startsWith('第 '));
});

test('bot chat live models: biggest successful input and context-window refusals', async () => {
  const { run } = await import('../src/db.ts');
  const { liveModels } = await import('../src/botchat.ts');
  const add = (inp: number, result: string, reason: string | null) => run(`INSERT INTO usage(ts, user_id, key_id, pool, model, path, status, result, reason, in_tok, latency_ms)
    VALUES(?,1,1,'private','gem-live','/v1/chat/completions',?,?,?,?,1)`, Date.now(), result === 'ok' ? 200 : 400, result, reason, inp);
  for (let i = 0; i < 5; i++) add(600000 + i, 'ok', null);
  add(140000, 'client', 'The input token count exceeds the maximum number of tokens allowed 131072.');
  const out = liveModels();
  assert.match(out, /gem-live：6 次，最大输入 [^；]+；报过超出窗口 131072（1 次）/);
});

test('restart log: deploys vs crashes and machine reboots reach the bot', async () => {
  const { setSetting } = await import('../src/db.ts');
  const { recordStart, recordStop, restartLog } = await import('../src/restarts.ts');
  const t = Date.now() - 3600e3;
  recordStart(t, 1000);
  setSetting('heartbeat_ts', String(t + 60e3)); recordStop(t + 70e3);
  recordStart(t + 120e3, 1000);
  setSetting('heartbeat_ts', String(t + 200e3));
  recordStart(t + 300e3, 2000);
  const out = restartLog();
  assert.match(out, /门户重启（更新 \/ 部署）/);
  assert.match(out, /门户意外退出后重启/);
  assert.match(out, /服务器整机重启/);
});

test('bot chat remember: only admins can write into the knowledge base', async () => {
  const { one } = await import('../src/db.ts');
  const { runTool } = await import('../src/botchat.ts');
  assert.match(await runTool('remember', { title: 't', content: 'x' }, 1, false), /只有站长/);
  const r = await runTool('remember', { title: '新渠道', content: '大锅饭今晚 10 点维护' }, 1, true);
  const id = Number(/#(\d+)/.exec(r)?.[1]);
  const doc = one('SELECT title, body, source FROM kb_docs WHERE id = ?', id)!;
  assert.equal(doc.title, '记忆 · 新渠道');
  assert.equal(doc.body, '大锅饭今晚 10 点维护');
  assert.equal(doc.source, 'discord');
  assert.match(await runTool('remember', { title: 'e', content: '  ' }, 1, true), /空的/);
});

test('stock watch: a watched item going from sold out to in stock posts once', async () => {
  const { restocked } = await import('../src/stock.ts');
  const it = (id: number, stock: number) => ({ id, name: '成品号' + id, stock, price: 16, sold: 0 });
  let r = restocked([it(47, 0), it(32, 0), it(41, 67)], [47, 32], {});
  assert.equal(r.msgs.length, 0);                        // unwatched 41 has stock, ignored
  r = restocked([it(47, 5), it(32, 0)], [47, 32], r.next);
  assert.equal(r.msgs.length, 1);
  assert.match(r.msgs[0], /成品号47[^]*库存 \*\*5\*\*[^]*\/item\/47/);
  assert.ok(!/<@/.test(r.msgs[0]));
  r = restocked([it(47, 3), it(32, 0)], [47, 32], r.next);
  assert.equal(r.msgs.length, 0);                        // still in stock: no repeat
  r = restocked([it(47, 0)], [47, 32], r.next);
  r = restocked([it(47, 9)], [47, 32], r.next);
  assert.equal(r.msgs.length, 1);                        // sold out, then restocked again
});

test('bot chat images: image attachments become data URLs, others and oversized ones are skipped', async () => {
  const { fetchImages } = await import('../src/botchat.ts');
  const real = globalThis.fetch;
  globalThis.fetch = (async () => new Response(Buffer.from('PNGDATA'))) as any;
  try {
    const out = await fetchImages([
      { url: 'https://cdn/a.png', content_type: 'image/png', size: 7 },
      { url: 'https://cdn/b.txt', content_type: 'text/plain', size: 7 },
      { url: 'https://cdn/c.jpg', content_type: 'image/jpeg', size: 50 << 20 },
    ]);
    assert.deepEqual(out, ['data:image/png;base64,' + Buffer.from('PNGDATA').toString('base64')]);
  } finally { globalThis.fetch = real; }
});

test('stock subscriptions: "补货的时候@我" adds the asker, stop removes them, restock posts ping them', async () => {
  process.env.STOCK_SHOP_URL = 'https://shop.example.test';
  const { setSetting } = await import('../src/db.ts');
  const { subscribe, subscribers, stockTick } = await import('../src/stock.ts');
  assert.match(subscribe('55555666667', true), /已订阅/);
  subscribe('55555666667', true);
  assert.deepEqual(subscribers(), ['55555666667']);
  assert.match(subscribe('nope', true), /没认出/);
  setSetting('bot_channel_id', 'C1'); setSetting('discord_bot_token', 'bot-token'); setSetting('stock_watch', '47'); setSetting('stock_last', '{"47":0}');
  const real = globalThis.fetch, posts: any[] = [];
  globalThis.fetch = (async (url: string, init: any) => {
    if (String(url).includes('shop.example.test')) return new Response(JSON.stringify({ code: 200, data: [{ id: 47, name: '成品号', stock: 3, price: 16 }] }));
    posts.push(JSON.parse(init.body)); return new Response('{}');
  }) as any;
  try { await stockTick(); } finally { globalThis.fetch = real; }
  assert.equal(posts.length, 1);
  assert.match(posts[0].content, /补货了[^]*\n<@55555666667>$/);
  assert.deepEqual(posts[0].allowed_mentions.users, ['55555666667']);
  assert.match(subscribe('55555666667', false), /已取消/);
  assert.match(subscribe('55555666667', false), /本来就没/);
});

test('usage watch: 小锅饭 quota / cooldown failures never make an error-streak ping', async () => {
  const { run, one, setSetting } = await import('../src/db.ts');
  const { watchUsage } = await import('../src/bot.ts');
  setSetting('bot_channel_id', 'chan'); setSetting('discord_bot_token', 'bot-token');
  run("INSERT INTO users(discord_id, name, handle, role, created_at) VALUES('555666888', 'quotaed', 'quotaed', 'user', 0)");
  const uid = one("SELECT id FROM users WHERE discord_id = '555666888'")!.id;
  const add = (ago: number, pool: string, result: string, status: number) =>
    run(`INSERT INTO usage(ts, user_id, key_id, pool, model, path, status, result, reason, latency_ms) VALUES(?,?,1,?,'gemini-3-flash','/v1/chat/completions',?,?,NULL,1)`, Date.now() - ago, uid, pool, status, result);
  const posts: string[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: any, init: any = {}) => {
    if (String(url).includes('discord.com')) { const b = JSON.parse(init.body); if (b.content.includes('<@555666888>')) posts.push(b.content); return new Response('{"id":"1"}'); }
    return real(url, init);
  }) as typeof fetch;
  try {
    setSetting('bot_watch_ts', String(Date.now() - 10 * 60e3));
    add(9 * 60e3, 'private', 'ok', 200);
    for (let i = 0; i < 4; i++) add((8 - i) * 60e3, 'private', 'quota', 429);
    add(3.5 * 60e3, 'private', 'no_account', 503);
    await watchUsage();
    assert.equal(posts.length, 0, posts.join('\n'));
    // real errors still count, and the 小锅饭 quota rows in between don't break the streak
    setSetting('bot_watch_ts', String(Date.now() - 3.2 * 60e3));
    add(3 * 60e3, 'private', 'client', 400); add(2.8 * 60e3, 'private', 'quota', 429);
    add(2.6 * 60e3, 'private', 'client', 400); add(2.4 * 60e3, 'private', 'client', 400);
    await watchUsage();
    assert.equal(posts.length, 1);
    assert.match(posts[0], /连续 \*\*3\*\* 次/);
  } finally { globalThis.fetch = real; }
});

test('proactive switch: off by default, nothing goes to Discord except what an admin posts by hand', async () => {
  const { setSetting } = await import('../src/db.ts');
  const { post, postAnnouncement } = await import('../src/bot.ts');
  setSetting('bot_channel_id', 'chan'); setSetting('discord_bot_token', 'bot-token');
  const real = globalThis.fetch, sent: string[] = [];
  globalThis.fetch = (async (_u: any, init: any) => { sent.push(JSON.parse(init.body).content); return new Response('{}'); }) as any;
  try {
    setSetting('bot_proactive', '0');
    assert.equal(await post('🚨 alert'), true);          // dropped, but reported as done so nothing retries
    assert.equal(sent.length, 0);
    await postAnnouncement('公告', 'body', '');
    assert.equal(sent.length, 1);
    setSetting('bot_proactive', '1');
    await post('🚨 alert');
    assert.equal(sent.length, 2);
  } finally { globalThis.fetch = real; }
});

test('bot boards never name the admins or show their own usage; site totals still include them', async () => {
  const { run, one } = await import('../src/db.ts');
  const { leaderboard } = await import('../src/bot.ts');
  const { chatContext } = await import('../src/botchat.ts');
  run("INSERT INTO users(discord_id, name, handle, role, created_at) VALUES('777000111', 'bossman', 'bossman', 'admin', 0)");
  const id = one("SELECT id FROM users WHERE discord_id = '777000111'")!.id;
  run(`INSERT INTO usage(ts, user_id, key_id, pool, auth_id, model, path, status, result, total_tok, latency_ms)
    VALUES(?,?,1,'shared','acc-own','boss-model','/v1/chat/completions',200,'ok',99000000,1)`, Date.now() - 1000, id);
  const board = leaderboard(Date.now() - 86400e3, Date.now() + 1, 'x'), ctx = chatContext('nobody');
  assert.ok(!board.includes('bossman'), board);
  assert.ok(!/bossman：/.test(ctx));
  assert.match(ctx, /boss-model/);                     // the per-model site line still counts it
});

test('仅补货通知: only restock posts go out and ping, even with 主动发消息 off', async () => {
  const { setSetting } = await import('../src/db.ts');
  const { post } = await import('../src/bot.ts');
  setSetting('bot_channel_id', 'chan'); setSetting('discord_bot_token', 'bot-token');
  const real = globalThis.fetch, sent: any[] = [];
  globalThis.fetch = (async (_u: any, init: any) => { sent.push(JSON.parse(init.body)); return new Response('{}'); }) as any;
  try {
    setSetting('bot_proactive', '0'); setSetting('bot_mentions', '1'); setSetting('bot_stock_only', '1');
    await post('🚨 <@123456789> alert', ['123456789']);
    assert.equal(sent.length, 0);                                   // other unprompted posts stay off
    await post('📦 补货了\n<@123456789>', ['123456789'], false, true);
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0].allowed_mentions.users, ['123456789']);
    setSetting('bot_proactive', '1');
    await post('🚨 <@123456789> alert', ['123456789']);
    assert.equal(sent.length, 2);
    assert.deepEqual(sent[1].allowed_mentions.users, []);           // goes out, but nobody is pinged
    assert.ok(!sent[1].content.includes('<@'));
    setSetting('bot_mentions', '0');
    await post('📦 补货了\n<@123456789>', ['123456789'], false, true);
    assert.deepEqual(sent[2].allowed_mentions.users, []);           // @ 人 off wins
  } finally { globalThis.fetch = real; setSetting('bot_stock_only', '0'); setSetting('bot_mentions', '1'); }
});

test('stock admin: refresh caches the shop list, ticking saves the watch list, a newly ticked in-stock item is not a "restock"', async () => {
  const { setSetting } = await import('../src/db.ts');
  const { stockAdmin, setWatched, restocked } = await import('../src/stock.ts');
  const real = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({ code: 200, data: [{ id: 48, name: '反重力', stock: 15, price: 17 }] }))) as any;
  try {
    const s = await stockAdmin(true);
    assert.equal(s.items[0].id, 48);
    assert.ok(s.at);
  } finally { globalThis.fetch = real; }
  assert.equal((await stockAdmin()).items[0].name, '反重力');   // cached, no fetch
  assert.deepEqual(setWatched([48, 32, 32, -1, 'x' as any]), [48, 32]);
  assert.deepEqual((await stockAdmin()).watched, [48, 32]);
  const r = restocked([{ id: 48, name: 'x', stock: 15, price: 17, sold: 0 }], [48], { 32: 0 });
  assert.equal(r.msgs.length, 0);
  assert.equal(r.next[48], 15);
  setSetting('stock_watch', '47,32');
});

test('verify / banned alerts carry the stored Google link; others and foreign hosts do not', () => {
  const row = { action_url: 'https://accounts.google.com/signin/continue?x=1', action_kind: 'verify' };
  assert.match(linkOf({ kind: 'verify', label: '', hint: '' }, row), /验证链接：<https:\/\/accounts\.google\.com\/signin\/continue\?x=1>/);
  assert.match(linkOf({ kind: 'banned', label: '', hint: '' }, { ...row, action_kind: 'appeal' }), /申诉链接/);
  assert.equal(linkOf({ kind: 'auth', label: '', hint: '' }, row), '');
  assert.equal(linkOf({ kind: 'verify', label: '', hint: '' }, {}), '');
  assert.equal(linkOf({ kind: 'verify', label: '', hint: '' }, { action_url: 'https://evil.example/', action_kind: 'verify' }), '');
});
