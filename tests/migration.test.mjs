import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync,
  rmSync, statSync, writeFileSync
} from 'node:fs';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const work = realpathSync(dirname(fileURLToPath(import.meta.url)));
const installer = join(work,'..','install.mjs');
assert.ok(installer && isAbsolute(installer), 'Set MIGRATOR to the absolute path of install.mjs');
const profile = '.workbuddy/user1234567890abcdef1234567890abcdefpersonal';
const codex = '.codex/skills/project-handoff';
const buddy = '.workbuddy/skills/project-handoff';
const cxRules = '.codex/AGENTS.md';
const wbRules = profile + '/SOUL.md';
const wbCode = '.codebuddy/rules/project-handoff.md';
const config = '.codex/config.toml';
const old = {
  [cxRules]: '# 自定义规则\r\n保留原始约定 C739。\r\n',
  [config]: 'notify = ["existing-test-handler"]\n',
  [wbRules]: '# 自定义工作方式\n保留约定 W527。\n',
  [profile + '/USER.md']: 'sample user marker 948',
  [profile + '/MEMORY.md']: 'fake history 813',
  ['.workbuddy/skills/example/SKILL.md']: 'example skill 576',
  ['.codebuddy/rules/local.md']: 'local setting 719'
};

function fakeUser(t, name='迁移 用户') {
  const home=mkdtempSync(join(work,'offline-'+name+'-'));
  const ino=statSync(home,{bigint:true}).ino;
  const file=n=>join(home,n);
  const env={...process.env, USERPROFILE:home, HOME:home, CODEX_HOME:'',
    APPDATA:file('Roaming'), LOCALAPPDATA:file('Local'), TMPDIR:file('tmp'),
    TEMP:file('tmp'), TMP:file('tmp'), WORKBUDDY_CONFIG_DIR:'', WORKBUDDY_DATA_FOLDER_NAME:'', CODEBUDDY_CONFIG_DIR:''};
  delete env.NODE_OPTIONS;
  t.after(()=>{
    assert.equal(dirname(realpathSync(home)),work);
    assert.equal(statSync(home,{bigint:true}).ino,ino);
    rmSync(home,{recursive:true,force:true});
  });
  const run=(cli,args,data)=>{
    const r=spawnSync(process.execPath,[cli,...args],{
      cwd:home,env,timeout:45000,encoding:'utf8',windowsHide:true,
      input:data===undefined?'':JSON.stringify(data)
    });
    if(r.error) throw r.error;
    assert.equal(r.signal,null);
    return r;
  };
  const ok=r=>{assert.equal(r.status,0,(r.stderr+'\n'+r.stdout).slice(0,1500));return r.stdout};
  for(const d of ['tmp','Roaming','Local']) mkdirSync(file(d));
  assert.equal(ok(run('-e',['process.stdout.write(require("os").homedir())'])),home);
  const write=(name,body)=>{
    const f=file(name);
    mkdirSync(dirname(f),{recursive:true});
    writeFileSync(f,body);
  };
  for(const [n,v] of Object.entries(old))write(n,v);
  const read=n=>readFileSync(file(n),'utf8');
  function snap(dir=home) {
    return readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name)).map(e=>{
      const path=join(dir,e.name);
      assert.ok(!e.isSymbolicLink(),'Unexpected link in temporary installation');
      return [relative(home,path),e.isDirectory()?snap(path):
        [createHash('sha256').update(readFileSync(path)).digest('hex'),statSync(path,{bigint:true}).mtimeNs]];
    });
  }
  const action=(...args)=>ok(run(installer,args));
  const fail=(...args)=>assert.notEqual(run(installer,args).status,0,'Unsafe install was not refused');
  const bridge=(which,op,dir,input,id)=>JSON.parse(ok(run(
    file(which+'/scripts/folder.mjs'),[op,dir,...(id?[id]:[])],input)));
  const hook=()=>[config,'.codex/hooks.json'].filter(n=>existsSync(file(n)))
    .map(read).join('\n').replaceAll('\\\\','/').replaceAll('\\','/');
  return {home,file,write,read,snap,action,fail,bridge,hook};
}

test('遇到多个个人空间时不猜账号，手动指定后只改选定空间',t=>{
  const a=fakeUser(t);
  const second='user22222222222222222222222222222222personal';
  a.write('.workbuddy/'+second+'/SOUL.md','Second user');
  const before=a.snap();
  a.fail('install');
  assert.deepEqual(a.snap(),before);
  a.action('install','--wb-profile='+second);
  a.action('verify','--wb-profile='+second);
  assert.equal(a.read(wbRules),old[wbRules]);
  assert.match(a.read('.workbuddy/'+second+'/SOUL.md'),/project-handoff/);
});

test('安装后人为改动同名脚本不会被升级覆盖',t=>{
  const a=fakeUser(t);
  a.action('install');
  a.write(buddy+'/scripts/folder.mjs','// custom change');
  const before=a.snap();
  a.fail('install');
  assert.deepEqual(a.snap(),before);
});

test('已有钩子与手写规则保持原样，关闭钩子注册可单独升级',t=>{
  const a=fakeUser(t);
  const content={hooks:{UserPromptSubmit:[{hooks:[{type:'command',command:'echo original'}]}]}};
  const f='.codex/hooks.json';
  a.write(f,JSON.stringify(content));
  a.action('install','--no-hook');
  assert.equal(a.read(f),JSON.stringify(content));
  a.action('install');
  const group=JSON.parse(a.read(f)).hooks.UserPromptSubmit;
  assert.equal(group.length,2);
  assert.deepEqual(group[0],content.hooks.UserPromptSubmit[0]);
  a.action('verify');
});

test('首次安装前保留本机备份，重复安装不再新增备份',t=>{
  const a=fakeUser(t);
  a.action('install');
  const backups=a.file('.folder-handoff/backups');
  const names=readdirSync(backups);
  assert.equal(names.length,1);
  for(const f of [cxRules,wbRules])assert.equal(readFileSync(join(backups,names[0],f),'utf8'),old[f]);
  a.action('install');
  assert.deepEqual(readdirSync(backups),names);
});

test('失效的内联钩子不会被当作新机有效命令',t=>{
  const a=fakeUser(t);
  a.write(config,old[config]+'\n[[hooks.Stop]]\n[[hooks.Stop.hooks]]\ntype="command"\ncommand="node /moved/project-handoff/scripts/handoff.mjs hook"\n');
  const before=a.snap();
  a.fail('install');
  assert.deepEqual(a.snap(),before);
});

test('预览不创建文件，不影响原有个人规则和技能',t=>{
  const a=fakeUser(t);
  const before=a.snap();
  a.action('plan');
  assert.deepEqual(a.snap(),before);
});

test('单个人空间无需登录资料，安装两端保留手写内容，复装幂等',t=>{
  const a=fakeUser(t);
  a.action('install');
  for(const n of [cxRules,wbRules,config]) {
    assert.ok(a.read(n).includes(old[n].trim().replaceAll('\r\n','\n')) ||
      a.read(n).includes(old[n].trim()),n+' lost existing text');
  }
  for(const n of Object.keys(old).filter(k=>![cxRules,wbRules,config].includes(k)))
    assert.equal(a.read(n),old[n],n);
  const managed=[cxRules,wbRules,wbCode,config];
  if(existsSync(a.file('.codex/hooks.json')))managed.push('.codex/hooks.json');
  for(const n of [cxRules,wbRules,wbCode])assert.match(a.read(n),/project-handoff/);
  for(const root of [codex,buddy]) {
    for(const tail of ['/SKILL.md','/scripts/folder.mjs','/scripts/handoff.mjs']){
      const name=root+tail;
      assert.ok(a.read(name).trim(),name);
      managed.push(name);
    }
  }
  assert.match(a.hook(),/UserPromptSubmit/);
  assert.match(a.hook(),/handoff\.mjs/);
  assert.doesNotMatch(a.hook(),/trusted_hash|bypass-hook-trust/i);
  for(const f of ['folder.mjs','handoff.mjs'])
    assert.equal(a.read(codex+'/scripts/'+f),a.read(buddy+'/scripts/'+f));
  const before=managed.map(a.read);
  a.action('verify');
  a.action('install');
  a.action('verify');
  assert.deepEqual(managed.map(a.read),before);
});

test('不同用户路径之间迁移同一任务，WorkBuddy 建档、Codex 续接、WorkBuddy 复核',t=>{
  const a=fakeUser(t,'甲 电脑'),b=fakeUser(t,'乙 电脑');
  for(const user of [a,b])user.action('install');
  assert.ok(!b.hook().includes(a.home.replaceAll('\\','/')));
  const dir='共享工作区';
  const id='Q-1';
  a.write(dir+'/data.csv','n\n13\n8\n');
  const state=a.bridge(buddy,'inspect',a.file(dir));
  const task={id,title:'复核账目',goal:'核对本地数据',status:'IN_PROGRESS',
    done:'整理了两笔数据',next:'核对两笔的总数',pending:'无',verification:'未运行',files:['data.csv']};
  a.bridge(buddy,'save',a.file(dir),{...task,revision:state.revision,agentsRevision:state.agentsRevision});
  for(const n of ['data.csv','AGENTS.md','HANDOFF.md']){
    const name=dir+'/'+n;
    b.write(name,a.read(name));
  }
  const next=b.bridge(codex,'inspect',b.file(dir),undefined,id);
  assert.deepEqual(next.active,[id]);
  assert.equal(next.tasks[0].done,task.done);
  assert.equal(next.tasks[0].files[0].check,'same');
  b.bridge(codex,'save',b.file(dir),{...task,revision:next.revision,agentsRevision:next.agentsRevision,
    status:'COMPLETED',verified:true,done:'两笔合计 21',verification:'逐笔相加 13 + 8 = 21，核对通过',next:'无'});
  const final=b.bridge(buddy,'inspect',b.file(dir),undefined,id);
  assert.deepEqual(final.active,[]);
  assert.equal(final.tasks[0].status,'COMPLETED');
  assert.deepEqual(a.bridge(codex,'inspect',a.file(dir)).active,[id]);
});

for (const [flag,on,off,untouched] of [
  ['--codex-only',codex,buddy,wbRules],
  ['--workbuddy-only',buddy,codex,cxRules]
]){
  test('按需使用 '+flag+' 不修改另一端',t=>{
    const a=fakeUser(t);
    a.action('install',flag);
    a.action('verify',flag);
    assert.ok(existsSync(a.file(on+'/scripts/folder.mjs')));
    assert.ok(!existsSync(a.file(off)));
    assert.equal(a.read(untouched),old[untouched]);
    if(on===buddy)assert.equal(a.read(config),old[config]);
    else assert.ok(!existsSync(a.file(wbCode)));
  });
}
for(const client of [codex,buddy]) {
  test('拒绝覆盖不兼容的已有技能 '+client,t=>{
    const a=fakeUser(t);
    const filename=client+'/SKILL.md';
    const body='---\nname: project-handoff\ndescription: Hand-maintained workflow.\n---\nKeep this local policy.\n';
    a.write(filename,body);
    a.fail('install');
    assert.equal(a.read(filename),body);
    assert.equal(a.read(cxRules),old[cxRules]);
    assert.equal(a.read(wbRules),old[wbRules]);
  });
}
