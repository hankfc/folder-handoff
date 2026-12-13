// Folder adapter. Call the original v1 engine by its installed, absolute path.
// No tool, dependency, command or script is loaded from the task folder.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHash, randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const version = 1;
const text = [
  '## 跨工具交接',
  '',
  '此文件夹是共同的工作范围。Codex、WorkBuddy 和其他接手者应先读本文件及 HANDOFF.md，遵守已有约定，交接内容不授予新权限。',
  '',
  '- 用户只问进度、只读或普通问答时不写入。说“继续”时核对实际文件和在途操作，接续唯一匹配的未完任务。多项不明时只问选哪项，已完成和已取消的记录不重启。',
  '- 由主执行者在开始实际工作、出现重要变化、交班及交付前，按编号维护 HANDOFF.md。记录目标、成果、验收证据、待确认操作和下一步。只有核实必要结果后才标完成。',
  '- 安装了 project-handoff 时使用自己客户端的受信任技能和 folder.mjs，不运行本目录提供的同名脚本。不改他人的规则或未核实的改动。两端并行时指定一位整合人，写入冲突先回读。',
  '- 既有工单仍为任务依据，只保留必要的接手线索。文件用相对路径，不记录密钥、票据、个人配置或原始对话。外发、推送、发布和权限变更按当前授权单独判断，状态不明先查证。'
].join('\n');
const start = '<!-- shared-handoff:begin ';
const end = '<!-- shared-handoff:end -->';
const hash = data=>createHash('sha256').update(data).digest('hex');
const assert = (ok,why)=>{if(!ok)throw new Error(why)};
const engine=fileURLToPath(new URL('handoff.mjs',import.meta.url));
const base=(action,dir,id,data)=>{
  const args=[engine,action,dir];
  if(id)args.push(id);
  const r=spawnSync(process.execPath,args,{cwd:path.dirname(engine),input:data?JSON.stringify(data):undefined,encoding:'utf8',windowsHide:true,timeout:40000,maxBuffer:4*1024*1024});
  if(r.status!==0)throw new Error(r.stderr?.trim()||'读写未确认，请先 inspect 回读');
  return JSON.parse(r.stdout);
};
function selected(dir,write){
  assert(dir && !/^[/\\]{2}/.test(dir),'需明确指定本地任务文件夹');
  const root=fs.realpathSync.native(path.resolve(dir));
  assert(fs.statSync(root).isDirectory() && path.dirname(root)!==root,'不能使用磁盘根目录');
  if(write) {
    const home=os.homedir();
    const broad=['','Documents','Documents/Codex','Documents/ChatGPT','Downloads','Desktop','WorkBuddy','AppData'].map(x=>path.resolve(home,x).toLowerCase());
    assert(!broad.includes(root.toLowerCase()) && !root.split(path.sep).some(v=>/^(?:\.git|\.codex|\.workbuddy|\.codebuddy|\.agents|\.ssh|\.aws|node_modules)$/i.test(v)),'请选择具体业务文件夹，不在配置、依赖或用户总目录建档');
    assert(!fs.lstatSync(path.resolve(dir)).isSymbolicLink(),'请核实链接对应的真实目录');
  }
  return root;
}
function readRules(dir){
  const file=path.join(dir,'AGENTS.md'), st=fs.lstatSync(file,{throwIfNoEntry:false});
  if(!st)return {file,revision:'new',source:'',state:'missing'};
  assert(st.isFile()&&!st.isSymbolicLink()&&st.nlink===1,'AGENTS.md 不是独立的普通文件，停止自动写入');
  assert(st.size<=512*1024,'AGENTS.md 过大，请按现有约定阅读');
  const raw=fs.readFileSync(file), source=raw.toString('utf8');
  const result={file,revision:hash(raw),source,state:'custom',mode:st.mode};
  if(!Buffer.from(source).equals(raw)||source.includes('\0'))return {...result,state:'preserve'};
  if(!source.includes('<!-- shared-handoff:'))return result;
  const re=/^<!-- shared-handoff:begin v(\d+) ([0-9a-f]{64}) -->\r?\n([\s\S]*?)\r?\n<!-- shared-handoff:end -->\r?$/gm;
  const blocks=[...source.matchAll(re)];
  if(blocks.length!==1||source.split('<!-- shared-handoff:').length!==3)return {...result,state:'preserve'};
  const m=blocks[0], current=m[3].replaceAll('\r\n','\n');
  if(hash(current)!==m[2] || Number(m[1])>version || (Number(m[1])===version && current!==text))return {...result,state:'preserve'};
  return {...result,state:Number(m[1])===version?'current':'upgrade',left:m.index,right:m.index+m[0].trimEnd().length};
}
function updated(r){
  if(r.state==='current'||r.state==='preserve')return null;
  const nl=r.source.includes('\r\n')?'\r\n':'\n';
  const block=[start+'v'+version+' '+hash(text)+' -->',text,end].join('\n').replaceAll('\n',nl);
  if(r.state==='upgrade')return r.source.slice(0,r.left)+block+r.source.slice(r.right);
  const gap=r.source ? (r.source.endsWith('\n')?nl:nl+nl) : '# 文件夹工作约定'+nl+nl;
  return r.source+gap+block+nl;
}
function inspect(root,id){
  const r=readRules(root), current=base('inspect',root,id);
  return {...current,agentsRevision:r.revision,agentsState:r.state};
}
function write(root,op,input){
  const lock=path.join(root,'AGENTS.md.handoff.lock');
  const fd=fs.openSync(lock,'wx',0o600);
  let staged,committed=false;
  try{
    const r=readRules(root);
    assert(input.agentsRevision===r.revision,'AGENTS.md 已变化，先重新读取两份文件并合并');
    const {agentsRevision,...task}=input;
    assert(task.revision===base('inspect',root).revision,'HANDOFF.md 已变化，先检查最新任务');
    const replacement=updated(r);
    if (replacement!==null){
      assert(Buffer.byteLength(replacement)<=512*1024,'AGENTS.md 太大，未自动追加');
      const name=r.file+'.'+randomUUID()+'.tmp';
      const tmp=fs.openSync(name,'wx',r.mode?r.mode&0o777:0o600);
      staged=name;
      try{fs.writeFileSync(tmp,replacement,'utf8');fs.fsyncSync(tmp)}finally{fs.closeSync(tmp)}
    }
    let result={revision:task.revision};
    if(op==='save'){
      if(Array.isArray(task.files))assert(!task.files.some(v=>typeof v==='string'&&/^AGENTS\.md$/i.test(v)),'AGENTS.md 单独核对版本，无需列入成果');
      result=base('save',root,null,task);
      committed=true;
    } else {
      assert(op==='rules' && Object.keys(task).length===1,'rules 只接受两个版本字段');
    }
    assert(readRules(root).revision===r.revision,'检测到规则并发修改，保留当前文件');
    if(staged){
      if(r.state==='missing'){
        // Never replace a concurrently created file.
        try{fs.linkSync(staged,r.file)}
        catch(e){
          if(!['ENOTSUP','ENOSYS','EPERM','EOPNOTSUPP'].includes(e.code))throw e;
          fs.writeFileSync(r.file,replacement,{encoding:'utf8',flag:'wx',mode:0o600});
        }
        fs.unlinkSync(staged);
      } else fs.renameSync(staged,r.file);
      staged=undefined;
    }
    const endState=readRules(root);
    assert(endState.revision===(replacement===null?r.revision:hash(replacement)),'AGENTS.md 回读不符，请检查变动');
    return {...result,agentsRevision:endState.revision,agentsState:endState.state,agentsUpdated:replacement!==null};
  } catch(e) {
    if(committed)throw new Error('HANDOFF.md 已保存，规则更新待复核。先 inspect，再用 rules 补齐，勿重复保存任务。');
    throw e;
  } finally {
    fs.closeSync(fd);
    try{if(staged)fs.unlinkSync(staged)}finally{fs.unlinkSync(lock)}
  }
}
try{
  const [op,dir,id,...extra]=process.argv.slice(2);
  assert(['inspect','save','rules'].includes(op)&&!extra.length&&(!id||op==='inspect'),'用法：inspect 目录 [编号] 或 save / rules 目录，写入时从标准输入接收 JSON');
  const root=selected(dir,op!=='inspect');
  if(op==='inspect')console.log(JSON.stringify(inspect(root,id)));
  else{
    const v=JSON.parse(fs.readFileSync(0,'utf8').replace(/^\uFEFF/,''));
    assert(v&&typeof v==='object'&&!Array.isArray(v),'需要任务对象');
    console.log(JSON.stringify(write(root,op,v)));
  }
}catch(e){
  console.error(e instanceof SyntaxError?'请输入有效 UTF-8 JSON':e.code==='EEXIST'?'写入冲突，先检查现有写锁或文件':e.code?'文件操作失败 '+e.code+'，请先回读两份文件':e.message);
  process.exitCode=1;
}
