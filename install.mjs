// Offline installer. No network, package downloads, account import or trust changes.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';

const repo = path.dirname(fileURLToPath(import.meta.url));
const home = path.resolve(os.homedir());
const here = (...s) => path.join(home,...s);
const digest = b => createHash('sha256').update(b).digest('hex');
const assert = (ok,msg) => {if (!ok) throw Error(msg)};
const stat = f => fs.lstatSync(f,{throwIfNoEntry:false});
const bytes = s => Buffer.from(s,'utf8');
const LF = s => s.replaceAll('\r\n','\n');
const rel = p => path.relative(home,p).split(path.sep).join('/');
const name = p => rel(p).replace(/^\.workbuddy\/user[^/]+personal\//i,'.workbuddy/<个人空间>/');
const [command='plan',...flags] = process.argv.slice(2);
const cx = !flags.includes('--workbuddy-only'), wb = !flags.includes('--codex-only');
const hook = cx && !flags.includes('--no-hook');
const codex = here('.codex'), buddy = here('.workbuddy');
const flagProfiles = flags.filter(s=>s.startsWith('--wb-profile='));
const stateFile=here('.folder-handoff','installed.json');
const entries=[];
const notices=[];
let state;
let backup;

function guard(file) {
  const r=rel(file);
  assert(r && !r.startsWith('../') && !path.isAbsolute(r),'不写入用户目录以外的路径');
  let cur=home;
  for (const part of r.split('/')) {
    cur=path.join(cur,part);
    const info=stat(cur);
    if(!info)break;
    assert(!info.isSymbolicLink(),'遇到链接，保留原状 '+name(file));
    if(cur===file)assert(info.isFile() && info.nlink===1,'目标必须是独立普通文件 '+name(file));
    else assert(info.isDirectory(),'父目录异常 '+name(file));
  }
}
function read(file) {
  guard(file);
  const st=stat(file);
  if(!st)return null;
  assert(st.size<=4*1024*1024,'现有配置过大，请手动检查 '+name(file));
  return fs.readFileSync(file);
}
function template(file){
  const f=path.join(repo,file);
  assert(fs.realpathSync.native(f)===f && stat(f)?.isFile(),'安装包文件缺失或为链接 '+file);
  const b=fs.readFileSync(f);
  assert(b.equals(bytes(b.toString('utf8'))),'安装包不是 UTF-8');
  return b;
}
function utf(b) {
  if(b===null)return '';
  const s=b.toString('utf8');
  assert(!s.includes('\0') && b.equals(bytes(s)),'发现非 UTF-8 配置，已保留原状');
  return s;
}
function add(file,data,kind='owned',old=read(file)) {
  const key=rel(file);
  const same=old?.equals(data) || (old && LF(utf(old))===LF(utf(data)));
  if(kind==='owned' && old && !same)
    assert(state[key]===digest(old),'检测到其他版本或手动修改，未覆盖 '+name(file));
  if(kind==='owned')state[key]=digest(same?old:data);
  if(!same)entries.push({file,old,data});
}
function rules(file,client) {
  const marker='<!-- local-folder-handoff:begin -->',end='<!-- local-folder-handoff:end -->';
  const original=read(file),content=utf(original), nl=content.includes('\r\n')?'\r\n':'\n';
  const block=LF(utf(template('rules/'+client+'.md'))).trim().replaceAll('\n',nl);
  const key=rel(file)+'#block';
  let next=content;
  if(content.includes(marker)||content.includes(end)) {
    const a=content.indexOf(marker), z=content.indexOf(end);
    assert(a>=0 && z>a && a===content.lastIndexOf(marker) && z===content.lastIndexOf(end),'规则边界异常，未修改 '+name(file));
    const previous=content.slice(a,z+end.length);
    if(LF(previous)!==LF(block)){
      assert(state[key]===digest(previous),'共享段有手工修改，保留原状 '+name(file));
      next=content.slice(0,a)+block+content.slice(z+end.length);
    }
  }else next=content+(content?(content.endsWith('\n')?nl:nl+nl):'')+block+nl;
  if(client==='workbuddy')assert(next.length<=9900,'WorkBuddy 当前个人配置过长，避免新增规则被截断');
  if(client==='codex')assert(Buffer.byteLength(next)<32768,'Codex 全局规则过长，请精简后再试');
  state[key]=digest(block);
  add(file,bytes(next),'merge',original);
}
function skill(client,dir) {
  const base=path.join(dir,'skills','project-handoff');
  const pair=path.join(base,'SKILL.md');
  guard(pair);
  if(stat(base) && !stat(pair) && fs.readdirSync(base).length)throw Error('同名技能目录不完整，保留原状 '+name(base));
  for(const file of ['folder.mjs','handoff.mjs'])add(path.join(base,'scripts',file),template('scripts/'+file));
  if(client==='codex')add(path.join(base,'agents','openai.yaml'),template('clients/codex/agents/openai.yaml'));
  add(pair,template('clients/'+client+'/SKILL.md'));
}
function profile() {
  const all=stat(buddy)?fs.readdirSync(buddy,{withFileTypes:true}).filter(d=>d.isDirectory()&&/^user[a-z0-9_-]+personal$/i.test(d.name)).map(d=>d.name):[];
  const chosen=flagProfiles[0]?.slice('--wb-profile='.length);
  if(flagProfiles.length)assert(all.includes(chosen),'--wb-profile 必须是已存在的个人空间子目录名');
  assert(chosen || all.length<=1,'检测到多个个人空间。请用 --wb-profile=目录名 指定一个，暂不写入。');
  const file=path.join(buddy,chosen||all[0]||'','SOUL.md');
  assert(read(file)!==null,'未找到 WorkBuddy 已初始化的个人规则。先在目标账号开一次普通本地任务，再重试。只装 Codex 可用 --codex-only。');
  return file;
}
function hookCommand() {
  let node=process.execPath;
  const helper=path.join(codex,'skills','project-handoff','scripts','handoff.mjs');
  if(process.platform==='win32') {
    if(/\s/.test(node)){
      // Query only the executable's existing, filesystem-backed short name.
      const shell=path.join(process.env.SystemRoot||'C:\\Windows','System32','cmd.exe');
      assert(!/[%!"&|^<>\r\n]/.test(node),'请使用 --no-hook 跳过此 Node 路径。');
      const probe=spawnSync(shell,['/d','/v:off','/q','/c','for %N in ("%FOLDER_HANDOFF_NODE%") do @echo %~sN'],
        {env:{...process.env,FOLDER_HANDOFF_NODE:node},encoding:'utf8',timeout:6000,windowsHide:true,windowsVerbatimArguments:true});
      const short=probe.stdout?.trim();
      assert(short && !/\s/.test(short) && stat(short) && fs.realpathSync.native(short)===fs.realpathSync.native(node),
        '无法生成无空格的 Node 命令。可改用 --no-hook 安装核心规则和技能。');
      node=short;
    }
    assert(!/[^\w.:/\\~-]/.test(node) && !/["$%!\x60\r\n]/.test(helper),'路径无法安全写入命令，请用 --no-hook');
    return node.replaceAll('\\','/')+' "'+helper.replaceAll('\\','/')+'" hook';
  }
  const quote=s=>"'"+s.replaceAll("'","'\\''")+"'";
  return quote(node)+' '+quote(helper)+' hook';
}
function codexHook() {
  const json=path.join(codex,'hooks.json'),toml=path.join(codex,'config.toml');
  const config=utf(read(toml)), old=read(json);
  const doc=old?JSON.parse(utf(old).replace(/^\uFEFF/,'')):{};
  assert(doc&&typeof doc==='object'&&!Array.isArray(doc),'hooks.json 格式不兼容');
  doc.hooks??={};
  assert(doc.hooks && typeof doc.hooks==='object'&&!Array.isArray(doc.hooks),'hooks.json 的 hooks 格式异常');
  const groups=doc.hooks.UserPromptSubmit??[];
  assert(Array.isArray(groups) && groups.every(x=>Array.isArray(x?.hooks)),'原有 UserPromptSubmit 格式异常');
  const identifies=x=>/project-handoff[\\/]scripts[\\/]handoff\.mjs/i.test(x);
  const lines=[];
  let section='';
  for (const line of config.split(/\r?\n/)) {
    if(/^\s*\[/.test(line))section=line.split('#')[0].trim();
    if(/^\s*command(?:Windows|_windows)?\s*=/.test(line)&&identifies(line))lines.push({section,line});
  }
  const registered=groups.flatMap(g=>g.hooks).filter(h=>identifies(h?.command||''));
  assert(lines.length+registered.length<=1,'已存在重复交接钩子，先在 Codex 核对');
  if(lines.length){
    const {section,line}=lines[0], value=line.slice(line.indexOf('=')+1).trim();
    const existing=value.startsWith('"')?JSON.parse(value):value.replace(/^'|'$/g,'');
    const target=hookCommand();
    const unquoted=target.replace(/"([^"\s]+)"/g,'$1');
    assert(section==='[[hooks.UserPromptSubmit.hooks]]' && (existing===target||existing===unquoted),'原有钩子路径、Node 或事件不同，请先核对，或用 --no-hook 跳过钩子');
    notices.push('保留 config.toml 中已有的交接钩子。');
    return;
  }
  if(registered.length){
    const h=registered[0];
    assert(h.type==='command' && !h.commandWindows && !h.command_windows && h.command===hookCommand(),'已有交接钩子命令不同，先核对 Node 和配置位置。没有改写其信任。');
    return;
  }
  if(/^\s*\[+hooks\.(?!state\b)/m.test(config))throw Error('现有 config.toml 含其他内联钩子。请用 --no-hook 安装核心功能，避免混用注册方式。');
  groups.push({hooks:[{type:'command',command:hookCommand(),timeout:4}]});
  doc.hooks.UserPromptSubmit=groups;
  add(json,bytes(JSON.stringify(doc,null,2)+'\n'),'merge',old);
}
function build(){
  entries.length=0;
  const prev=read(stateFile);
  state=Object.assign(Object.create(null),prev?JSON.parse(utf(prev)):{});
  if(cx) {
    assert(!process.env.CODEX_HOME || path.resolve(process.env.CODEX_HOME)===codex,'当前 CODEX_HOME 为自定义位置，需手动合并，不写错目录。');
    assert(!utf(read(path.join(codex,'AGENTS.override.md'))).trim(),'检测到 AGENTS.override.md 会覆盖全局规则，请先核对。');
    skill('codex',codex);
    rules(path.join(codex,'AGENTS.md'),'codex');
    if(hook)codexHook();
  }
  if(wb){
    assert(!process.env.WORKBUDDY_CONFIG_DIR && !process.env.WORKBUDDY_DATA_FOLDER_NAME && !process.env.CODEBUDDY_CONFIG_DIR,'检测到自定义 WorkBuddy 配置路径，请手动核实。');
    const soul=profile();
    skill('workbuddy',buddy);
    rules(soul,'workbuddy');
    add(here('.codebuddy','rules','project-handoff.md'),template('rules/workbuddy-code.md'));
  }
  if(command!=='verify'||prev)add(stateFile,bytes(JSON.stringify(state,null,2)+'\n'),'state',prev);
  else notices.push('本机没有此安装器的版本清单，运行一次 install 即可登记已核对的组件。');
}
function equal(x,y){return x===null||y===null?x===y:x.equals(y)}
function put(file,expected,data) {
  assert(equal(read(file),expected),'文件已经变化，请再次预览 '+name(file));
  fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
  guard(file);
  const tmp=file+'.'+randomUUID()+'.tmp';
  const fd=fs.openSync(tmp,'wx',stat(file)?.mode&0o777||0o600);
  try{
    try{fs.writeFileSync(fd,data);fs.fsyncSync(fd)}finally{fs.closeSync(fd)}
    assert(equal(read(file),expected),'写入冲突 '+name(file));
    if(expected===null){
      fs.copyFileSync(tmp,file,fs.constants.COPYFILE_EXCL);
    }else fs.renameSync(tmp,file);
  }finally{if(stat(tmp))fs.unlinkSync(tmp)}
}
function apply(){
  if(entries.length===0)return;
  const lock=here('.folder-handoff','install.lock');
  guard(lock);
  fs.mkdirSync(path.dirname(lock),{recursive:true,mode:0o700});
  const fd=fs.openSync(lock,'wx',0o600);
  const done=[];
  try{
    const stamp=new Date().toISOString().replaceAll(':','-')+'-'+randomUUID().slice(0,8);
    for(const row of entries){
      if(row.old===null)continue;
      backup=here('.folder-handoff','backups',stamp);
      put(path.join(backup,rel(row.file)),null,row.old);
    }
    for(const row of entries){
      put(row.file,row.old,row.data);
      done.push(row);
      assert(equal(read(row.file),row.data),'回读不一致 '+name(row.file));
    }
    build();
    assert(!entries.length,'重复检查仍需变更');
  }catch(err){
    for(const row of done.reverse()) {
      try{
        assert(equal(read(row.file),row.data),'出现并发修改');
        if(row.old===null)fs.unlinkSync(row.file);
        else put(row.file,row.data,row.old);
      }catch{console.error('请人工检查 '+name(row.file))}
    }
    throw err;
  }finally{fs.closeSync(fd);fs.unlinkSync(lock)}
}
function main(){
  if(['help','--help','-h'].includes(command)){
    console.log('node install.mjs [plan|install|verify] [--codex-only|--workbuddy-only] [--no-hook] [--wb-profile=个人空间目录名]');return;
  }
  assert(Number(process.versions.node.split('.')[0])>=18,'需要 Node.js 18 或更高版本。');
  assert(['plan','install','verify'].includes(command)&&flags.every(v=>['--codex-only','--workbuddy-only','--no-hook'].includes(v)||v.startsWith('--wb-profile='))&&(cx||wb)&&flagProfiles.length<=1,'参数错误，请运行 node install.mjs --help');
  build();
  for(const e of entries)console.log(e.old?'合并或更新':'新建',name(e.file));
  if(command==='plan'){console.log('预览结束，未写入。待变化文件数',entries.length);return}
  if(command==='install')apply();
  assert(!entries.length,'尚未完成安装，请先运行 install。');
  console.log('已核对文件内容：'+[cx?'Codex':'',wb?'WorkBuddy':''].filter(Boolean).join(' + '));
  if(hook)console.log('钩子配置存在。请在 Codex /hooks 核对状态，新钩子须本人审阅信任。');
  if(!hook && cx)console.log('已跳过钩子配置，原钩子不变。');
  for(const n of new Set(notices))console.log(n);
  console.log('文件校验未调用模型。请在新会话用普通测试文件夹验证实际续接。');
}
try{main()}catch(e){
  console.error('已停止。',e.code|| (e instanceof SyntaxError?'配置格式异常，未输出文件内容。':e.message));
  process.exitCode=1;
}finally{if(backup)console.log('原文件备份仅存本机 ~/'+rel(backup))}
