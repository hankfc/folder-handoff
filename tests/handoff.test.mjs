import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const work = realpathSync(dirname(fileURLToPath(import.meta.url)));
const cli = join(work, '..', 'scripts', 'handoff.mjs');
const draft = {
  revision: 'new', id: 'R-1', title: '汇总订单', status: 'IN_PROGRESS',
  goal: '核实分区金额之和', done: '已检查两条记录', next: '核对总额',
  verification: '未运行', pending: '无', files: ['data.csv']
};
const verified = {
  status: 'COMPLETED', verified: true, done: '已核实两条记录',
  verification: '独立逐行加总，20 + 30 = 50 元，核对通过', next: '无'
};

function project(t) {
  const dir = mkdtempSync(join(work, 'handoff-test-示例 目录-'));
  t.after(() => {
    assert.equal(dirname(realpathSync(dir)), work);
    rmSync(dir, { recursive: true, force: true });
  });
  const file = join(dir, 'HANDOFF.md');
  writeFileSync(join(dir, 'data.csv'), 'region,amount\n东,20\n西,30\n');
  const snapshot = () => readdirSync(dir).sort().map(name => {
    const path = join(dir, name);
    return [name, statSync(path).mtimeMs, readFileSync(path, 'utf8')];
  });
  function run(command, payload, expectFailure = false) {
    const args = command === 'hook' ? [cli, command] : [cli, command, dir];
    const res = spawnSync(process.execPath, args, {
      cwd: dir, input: JSON.stringify(payload), encoding: 'utf8', timeout: 10000
    });
    if (res.error) throw res.error;
    assert.equal(res.signal, null);
    if (expectFailure) assert.notEqual(res.status, 0, 'unsafe write succeeded');
    else assert.equal(res.status, 0, res.stderr || res.stdout);
    return res.stdout;
  }
  const inspect = () => JSON.parse(run('inspect'));
  const save = patch => run('save', { ...draft, ...patch });
  const reject = patch => {
    const before = snapshot();
    run('save', { ...draft, ...patch }, true);
    assert.deepEqual(snapshot(), before, 'a rejected write changed the project');
  };
  return { dir, file, snapshot, run, inspect, save, reject };
}

test('查询新项目不写入，首次保存支持带空格的中文项目与文件名', t => {
  const p = project(t);
  const before = p.snapshot();
  const initial = p.inspect();
  assert.equal(initial.revision, 'new');
  assert.deepEqual(initial.tasks, []);
  assert.deepEqual(p.snapshot(), before);
  writeFileSync(join(p.dir, '订单 汇总.md'), '两区合计 50 元');
  p.save({ files: ['data.csv', '订单 汇总.md'] });
  const current = p.inspect();
  assert.notEqual(current.revision, 'new');
  assert.deepEqual(current.active, ['R-1']);
  assert.equal(current.tasks[0].status, 'IN_PROGRESS');
  assert.match(readFileSync(p.file, 'utf8'), /订单 汇总\.md/);
});

test('更新同一任务后，旧版本无法覆盖较新的验收记录', t => {
  const p = project(t);
  p.save();
  const { revision } = p.inspect();
  p.save({ revision, ...verified });
  p.reject({ revision, done: '过期会话的修改' });
  const current = p.inspect();
  assert.notEqual(current.revision, revision);
  assert.equal(current.tasks.length, 1);
  assert.equal(current.tasks[0].status, 'COMPLETED');
  assert.deepEqual(current.active, []);
});

test('完成任务必须明确确认且附有验收证据', t => {
  const p = project(t);
  p.save();
  const { revision } = p.inspect();
  p.reject({ revision, ...verified, verified: false });
  p.reject({ revision, ...verified, verification: '' });
  p.save({ revision, ...verified });
  assert.equal(p.inspect().tasks[0].status, 'COMPLETED');
});

test('同时保留多个任务，只列出进行中、受阻或待验收的编号', t => {
  const p = project(t);
  p.save();
  for (const [id, status] of [['R-2', 'CANCELLED'], ['R-3', 'BLOCKED'], ['R-4', 'REVIEW']]) {
    p.save({ id, status, revision: p.inspect().revision, title: id + ' 汇总订单' });
  }
  assert.deepEqual(p.inspect().active.sort(), ['R-1', 'R-3', 'R-4']);
  p.save({ revision: p.inspect().revision, ...verified });
  const current = p.inspect();
  assert.equal(current.tasks.length, 4);
  assert.deepEqual(current.active.sort(), ['R-3', 'R-4']);
});

test('保留已有人工交接单，即使传入其当前版本也不能覆盖', t => {
  const p = project(t);
  writeFileSync(p.file, '# 团队交班单\r\n请保留本段。\r\n');
  const before = p.snapshot();
  const current = p.inspect();
  assert.equal(current.mode, 'external');
  assert.deepEqual(p.snapshot(), before);
  p.reject({ revision: current.revision ?? 'new' });
});

test('拒绝跨目录读取，即使目标文件确实存在', t => {
  const p = project(t);
  p.reject({ files: ['../handoff.test.mjs'] });
});

test('拒绝把凭据信息写进摘要', t => {
  project(t).reject({ done: 'password=abcdefghi' });
});

test('提交提示时只输出固定上下文，不复述提示、标题或任务正文，不改文件', t => {
  const p = project(t);
  p.save({ title: 'PrivateTitle721', done: 'PrivateDone832', next: 'PrivateNext943' });
  const before = p.snapshot();
  const raw = p.run('hook', {
    hook_event_name: 'UserPromptSubmit', cwd: p.dir, prompt: '继续 PrivatePrompt654'
  });
  const { hookSpecificOutput: out } = JSON.parse(raw);
  assert.equal(out.hookEventName, 'UserPromptSubmit');
  assert.ok(out.additionalContext.trim());
  assert.doesNotMatch(raw, /Private(Title721|Done832|Next943|Prompt654)/i);
  assert.deepEqual(p.snapshot(), before);
});

test('跨设备续接核查同名文件变化、缺失，禁止用缺失的成果验收', t => {
  const p = project(t);
  p.save();
  const { revision } = p.inspect();
  const check = () => {
    const result = spawnSync(process.execPath, [cli,'inspect',p.dir,'R-1'], {encoding:'utf8'});
    assert.equal(result.status, 0);
    return JSON.parse(result.stdout).tasks[0].files[0].check;
  };
  assert.equal(check(), 'same');
  writeFileSync(join(p.dir,'data.csv'), 'region,amount\n东,21\n西,29\n');
  assert.equal(check(), 'changed');
  rmSync(join(p.dir,'data.csv'));
  assert.equal(check(), 'missing');
  p.reject({ revision, ...verified });
});

test('写入锁未释放时拒绝争写，保留原锁，已关闭编号不被旧任务重新打开', t => {
  const p = project(t);
  p.save({ ...verified });
  const { revision }=p.inspect();
  p.reject({ revision });
  writeFileSync(p.file+'.lock','existing');
  p.reject({ revision, id:'R-2' });
});

test('对手工追加的内容保持原样，不把存量记录重建为空白', t => {
  const p = project(t);
  p.save();
  writeFileSync(p.file,readFileSync(p.file,'utf8')+'\n## 另附的人工验收说明\n已保留原稿。\n');
  const state=p.inspect();
  assert.equal(state.mode,'external');
  p.reject({revision:state.revision});
});

test('未确认的在途操作不能以已完成关闭，敏感文件和中文密钥不写入', t => {
  const p = project(t);
  p.reject({...verified, pending:'提交结果未知'});
  p.reject({done:'密钥：example_only'});
  p.reject({files:['.env.local']});
});
