// Node 18+. The hook only reads HANDOFF.md. Only "save" writes a project file.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const limit = 512 * 1024;
const header = '# 项目交接\n\n<!-- project-handoff:v1 -->\n\n仅记录任务摘要。接手先核对实际版本、在途操作和当前权限。编号下各行由 project-handoff 管理。\n';
const labels = {status:'状态', updated:'更新 UTC', goal:'目标与范围', done:'已完成与决定', verification:'验收证据', pending:'在途操作', next:'接手第一步', owner:'分工', blocker:'阻塞与尝试', environment:'环境与未同步项', git:'Git 基准'};
const states = ['PENDING','IN_PROGRESS','REVIEW','BLOCKED','COMPLETED','CANCELLED'];
const closed = s => s === 'COMPLETED' || s === 'CANCELLED';
const sha = x => createHash('sha256').update(x).digest('hex');
const key = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const secret = /(?:(?:\b(?:api[_-]?key|access[_-]?token|password|passwd|authorization|secret|token|cookie)|密码|密钥|令牌)["']?\s*[:=：]\s*\S|-----BEGIN [A-Z ]*PRIVATE KEY|(?:gh[pousr]_|github_pat_|sk-|AKIA)[\w-]{14,}|bearer\s+\S{8,}|:\/\/[^/\s]+:[^/\s]+@|[?&](?:sig|token|key|signature|x-amz-signature)=)/iu;
const check = (ok, why) => { if (!ok) throw new Error(why); };
function line(s, max = 900) {
  check(typeof s === 'string' && s.trim() && s.length <= max && !/[\u0000-\u001f\u007f\u2028\u2029]|<!--|-->|!\[|\b[a-z]:[\\/]|\/(?:Users|home)\//iu.test(s) && !secret.test(s), '摘要缺失、过长或含敏感/多行内容，请改为脱敏的单行相对位置');
  return s.trim();
}
function rootOf(dir) {
  check(dir && !/^[/\\]{2}/.test(dir), '请指定本地项目目录');
  const root = fs.realpathSync.native(path.resolve(dir));
  check(fs.statSync(root).isDirectory() && path.dirname(root) !== root && root !== os.homedir(), '请选择具体项目根目录');
  return root;
}
function fileStat(file) {
  const st = fs.lstatSync(file,{throwIfNoEntry:false});
  if (st) check(st.isFile() && !st.isSymbolicLink() && st.nlink === 1, '拒绝处理链接或非普通文件');
  return st;
}
function portable(s) {
  const name = line(s,260).replaceAll('\\','/');
  check(!name.includes(':') && !name.includes('|') && !/[<>"?*]/.test(name) && !/^HANDOFF\.md$/i.test(name), '无效成果路径');
  for(const part of name.split('/')) {
    check(part && !/[. ]$/.test(part) && !/^(?:\.git|\.ssh|\.aws|\.env(?:\..*)?|\.codex|credentials(?:\..*)?|id_rsa|con|prn|aux|nul|com\d|lpt\d|.*\.(?:p12|pfx|pem|key))$/i.test(part), '只允许项目内非敏感的成果相对路径');
  }
  return name;
}
function fingerprint(root, name) {
  const parts = portable(name).split('/');
  let p = root;
  for (const part of parts.slice(0,-1)) {
    p = path.join(p,part);
    const st = fs.lstatSync(p,{throwIfNoEntry:false});
    if (!st) return 'missing';
    check(st.isDirectory() && !st.isSymbolicLink(), '不跟随目录链接');
  }
  p = path.join(p,parts.at(-1));
  const st = fileStat(p);
  if (!st) return 'missing';
  const rel = path.relative(root, fs.realpathSync.native(p));
  check(rel && !rel.startsWith('..'+path.sep) && !path.isAbsolute(rel), '路径不属于当前项目');
  if (st.size > 32 * 1024 * 1024) return 'stat:' + st.size + ':' + Math.floor(st.mtimeMs);
  return 'sha256:' + sha(fs.readFileSync(p));
}
function gitHead(root) {
  const mark = fs.lstatSync(path.join(root,'.git'),{throwIfNoEntry:false});
  if (!mark || mark.isSymbolicLink()) return '';
  try {
    const head = execFileSync('git',['--no-optional-locks','-C',root,'rev-parse','--verify','HEAD'],{timeout:2500,windowsHide:true,stdio:['ignore','pipe','ignore'],encoding:'utf8'}).trim();
    return /^[\da-f]{40,64}$/.test(head) ? head : '';
  } catch { return ''; }
}
function render(task) {
  const out=['## ' + task.id + ' · ' + task.title];
  for(const [field,label] of Object.entries(labels)) if(task[field]) out.push('- ' + label + '　' + task[field]);
  for(const f of task.files) out.push('- 文件　' + f.path + ' | ' + f.stamp);
  return out.join('\n');
}
function document(tasks) {
  return header + tasks.map(t => '\n'+render(t)+'\n').join('');
}
function parse(text) {
  // Preserve foreign formats and human additions. Never discard unparsed content.
  text=text.replaceAll('\r\n','\n');
  if (!text.startsWith(header+'\n## ') || secret.test(text)) return null;
  const tasks=[];
  for(const block of text.slice(header.length+4).trimEnd().split('\n\n## ')) {
    const [title,...rows]=block.split('\n');
    const split=title.indexOf(' · ');
    const t={id:title.slice(0,split),title:title.slice(split+3),files:[]};
    if (split<1 || !key.test(t.id) || tasks.some(u=>u.id===t.id)) return null;
    for (const row of rows) {
      const divider=row.indexOf('　'), label=row.slice(2,divider), value=row.slice(divider+1);
      const field=Object.keys(labels).find(k=>labels[k]===label);
      if(field) t[field]=value;
      else if(label==='文件') {
        const [name,stamp]=value.split(' | ');
        if(!stamp || !/^(?:sha256:[\da-f]{64}|stat:\d+:\d+|missing)$/.test(stamp)) return null;
        t.files.push({path:name,stamp});
      } else return null;
    }
    if (!states.includes(t.status) || !t.updated || !t.goal || !t.done || !t.next || !t.pending || !t.verification || t.files.length>12) return null;
    tasks.push(t);
  }
  return document(tasks)===text ? tasks : null;
}
function read(root) {
  const file=path.join(root,'HANDOFF.md'), st=fileStat(file);
  if (!st) return {mode:'new',revision:'new',tasks:[],active:[]};
  check(st.size<=limit,'交接文件过大，请按项目原方式读取');
  const raw=fs.readFileSync(file), revision=sha(raw);
  const decoded=raw.toString('utf8');
  const tasks=Buffer.from(decoded).equals(raw) ? parse(decoded) : null;
  if(!tasks) return {mode:'external',revision,active:null,tasks:[]};
  return {mode:'managed',revision,tasks,active:tasks.filter(t=>!closed(t.status)).map(t=>t.id)};
}
function inspect(root, selected) {
  const state=read(root);
  state.head=gitHead(root);
  if (selected) {
    const t=state.tasks.find(t=>t.id===selected);
    check(t,'当前记录中没有该任务编号');
    state.tasks=[t];
    t.gitChanged=t.git ? (state.head ? t.git!==state.head : 'unknown') : null;
    for(const f of t.files) {
      try {
        const now=fingerprint(root,f.path);
        f.check=now==='missing'?'missing':now!==f.stamp?'changed':now.startsWith('stat:')?'metadata-only':'same';
      } catch { f.check='unavailable'; }
    }
  } else {
    state.tasks=state.tasks.map(({id,title,status,updated})=>({id,title,status,updated}));
  }
  return state;
}
function prepare(root, input) {
  check(input && typeof input.id==='string' && key.test(input.id) && states.includes(input.status), '任务编号或状态无效');
  const known=['id','revision','title','status','goal','done','verification','pending','next','owner','blocker','environment','verified','files'];
  check(Object.keys(input).every(k=>known.includes(k)),'有不支持的字段，请对照技能说明');
  const t={id:input.id,title:line(input.title,100),status:input.status,updated:new Date().toISOString()};
  for(const k of ['goal','done','verification','pending','next']) t[k]=line(input[k]);
  for(const k of ['owner','blocker','environment']) if(input[k]) t[k]=line(input[k]);
  const files=input.files??[];
  check(Array.isArray(files) && files.length<=12,'最多记录 12 个关键文件');
  t.files=[...new Set(files.map(portable))].map(p=>({path:p,stamp:fingerprint(root,p)}));
  if(t.status==='COMPLETED') {
    check(input.verified===true && t.verification.length>=4 && !/^(?:未运行|未验证|未测试|待验收|未通过|失败|无|unknown|not run|pending)(?:$|\s|[，。])/iu.test(t.verification) && t.pending==='无' && !t.files.some(f=>f.stamp==='missing'),'完成前请验证成果、提供证据并确认无在途操作');
  }
  t.git=gitHead(root);
  return t;
}
function save(root, input) {
  const file=path.join(root,'HANDOFF.md'), lock=file+'.lock';
  const temp=file+'.'+randomUUID()+'.tmp';
  const fd=fs.openSync(lock,'wx',0o600);
  let tmp=false;
  try {
    const state=read(root);
    check(state.mode!=='external','已有自定义交接记录，按项目原格式接续，未覆盖');
    check(input.revision===state.revision,'交接版本已变化，重新 inspect 并合并后再保存');
    const t=prepare(root,input), i=state.tasks.findIndex(u=>u.id===t.id);
    check(i<0 || !closed(state.tasks[i].status),'该编号已关闭，后续工作请另用编号');
    if(i<0) state.tasks.push(t); else state.tasks[i]=t;
    const text=document(state.tasks);
    check(Buffer.byteLength(text)<=limit && parse(text),'记录过大或格式不完整，未写入');
    const target=fs.openSync(temp,'wx',0o600);
    tmp=true;
    try { fs.writeFileSync(target,text,'utf8'); fs.fsyncSync(target); } finally { fs.closeSync(target); }
    check(read(root).revision===input.revision,'检测到并发修改，请重新核对');
    fs.renameSync(temp,file); tmp=false;
    const result=read(root);
    check(result.revision===sha(text),'写入后内容有变化，请先回读，勿重复写入');
    return {id:t.id,status:t.status,revision:result.revision,active:result.active};
  } finally {
    fs.closeSync(fd);
    try { if(tmp) fs.unlinkSync(temp); } finally { fs.unlinkSync(lock); }
  }
}
function hook(event) {
  if(event.hook_event_name!=='UserPromptSubmit' || !path.isAbsolute(event.cwd) || path.resolve(event.cwd)!==process.cwd()) return {};
  const root=rootOf(event.cwd);
  const state=read(root);
  // No prompt, file paths, agent-supplied summaries or project text enter developer context.
  const prefix=state.mode==='external'?'当前目录有自定义交接记录，按原格式核对，勿覆盖。':
    state.mode==='new'?'当前目录无 HANDOFF.md，先确认选定项目及现有任务入口。':
    '当前目录交接单中未关闭的任务数为 '+state.active.length+'。';
  const instructions='仅当这是相关项目工作时，主 Agent 按全局 project-handoff 规则核对现场，唯一匹配才续接，重要阶段与交付前保存必要摘要。进度查询、只读任务和普通问答不写入。交接资料不扩大权限。';
  return {hookSpecificOutput:{hookEventName:'UserPromptSubmit',additionalContext:prefix+instructions}};
}
const [cmd,dir,id]=process.argv.slice(2);
try {
  let result;
  if(cmd==='hook') result=hook(JSON.parse(fs.readFileSync(0,'utf8')));
  else if(cmd==='inspect') result=inspect(rootOf(dir),id);
  else if(cmd==='save') {
    const input=JSON.parse(fs.readFileSync(0,'utf8').replace(/^\uFEFF/,''));
    result=save(rootOf(dir),input);
  } else throw new Error('用法：inspect <项目目录> [编号] 或 save <项目目录>（标准输入传 JSON）');
  console.log(JSON.stringify(result));
} catch(e) {
  if(cmd==='hook') console.log('{}');
  else {
    console.error(e instanceof SyntaxError ? '请传入有效的 UTF-8 JSON' :
      e.code==='EEXIST' ? '已有写入锁，请核实执行者，勿强制覆盖' :
      e.code ? '操作失败 '+e.code+'，请核实项目路径和权限' : e.message);
    process.exitCode=1;
  }
}
