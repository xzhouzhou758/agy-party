// 硅基流动 Embedding / Rerank 路由匹配与配置校验单元测试
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmpDir = mkdtempSync(join(tmpdir(), 'agy-pot-sf-'));
process.env.SF_DIR = tmpDir;
process.env.DATA_DIR = tmpDir;

const { sfKind, sfView, sfUpdate } = await import('../src/sf.ts');

test('sfKind 仅精确匹配 /v1/embeddings 与 /v1/rerank 两个路径', () => {
  assert.equal(sfKind('/v1/embeddings'), 'embeddings');
  assert.equal(sfKind('/v1/rerank/'), 'rerank');
  assert.equal(sfKind('/v1/chat/completions'), null);
  assert.equal(sfKind('/v1/embeddings/x'), null);
});

test('sfUpdate 与 sfView 正确读写模型开关及脱敏密钥尾号', () => {
  const v0 = sfView();
  assert.equal(v0.keySet, false);
  const v1 = sfUpdate({ enabled: true, key: 'sk-sf-test-12345678', rpm: 30 });
  assert.equal(v1.keySet, true);
  assert.equal(v1.keyTail, '5678');
  assert.equal(v1.rpm, 30);
  rmSync(tmpDir, { recursive: true, force: true });
});
