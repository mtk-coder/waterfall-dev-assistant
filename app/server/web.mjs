import { aiSession } from '../integrations/ai-session.mjs';
import { taskUuid } from '../core/ai-results.mjs';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import {createServer} from 'node:http';
import { handle as projects } from './projects.mjs';
import { attachments } from './attachments.mjs';
import { parseJSON } from '../core/json.mjs';
import { reviewState, reviewDiff, summary } from '../services/review/summary.mjs';
import { apply as applyStep } from '../services/review/apply.mjs';

import {streamLimit,jsonLimit} from './request-size.mjs';

// ルート名は固定し、未導入の機能だけをスキップする。
const handlers=new Map([['projects',projects],['related',projects]]);
for(const name of ['security','inspection','tasks','design','uml','spec-change','implementation','knowledge','ai-rules','ai-settings','draft-check','consistency','testing','traceability','github','conflicts','nonfunctional','baselines','phase-decisions','requirements','ledger','display-name']){
 const file=new URL('./'+name+'.mjs',import.meta.url);
 if(existsSync(file))handlers.set(name,async args=>(await import(file.href)).handle(args));
}
// ダッシュボードは作業中のタスクの識別子だけを受け取る。値は移動先の画面が API で照合する。
const workQuery=/^\/\?(?:workProjectId=[^&]*&)?(?:workPlanId=[^&]*&)?workTaskId=[^&]*$/;
const front = new URL('../../front/', import.meta.url);
// 公開するファイルだけを登録し、画面の URL と保存場所を分ける。
const pages = new Map([
  ['/static/pages/design/design-check.js', ['pages/design/design-check.js','text/javascript']],
  ['/static/pages/design/spec-change.js', ['pages/design/spec-change.js','text/javascript']],
  ['/static/pages/design/nonfunctional.js', ['pages/design/nonfunctional.js','text/javascript']],
  ['/static/pages/design/versions.js', ['pages/design/versions.js','text/javascript']],
  ['/static/pages/design/baselines.js', ['pages/design/baselines.js','text/javascript']],
  ['/static/pages/design/required-materials.js', ['pages/design/required-materials.js','text/javascript']],
  ['/static/pages/design/requirement-links.js', ['pages/design/requirement-links.js','text/javascript']],
  ['/static/pages/tasks/phase-decisions.js', ['pages/tasks/phase-decisions.js','text/javascript']],
  ['/static/pages/traceability/requirements.js', ['pages/traceability/requirements.js','text/javascript']],
  ['/static/pages/ledger/change-requests.js', ['pages/ledger/change-requests.js','text/javascript']],
  ['/static/pages/ledger/parts.js', ['pages/ledger/parts.js','text/javascript']],
  ['/static/pages/ledger/decisions.js', ['pages/ledger/decisions.js','text/javascript']],
  ['/static/pages/ledger/outline.js', ['pages/ledger/outline.js','text/javascript']],
  ['/static/pages/testing/proposals.js', ['pages/testing/proposals.js','text/javascript']],
  ['/static/shared/conflicts.js', ['shared/conflicts.js','text/javascript']],
  ['/shared/conflicts.css', ['styles/conflicts.css','text/css']],
  ['/static/shared/fold.js', ['shared/fold.js','text/javascript']],
  ['/static/shared/task-status.js', ['shared/task-status.js','text/javascript']],
  ['/static/shared/draft-undo.js', ['shared/draft-undo.js','text/javascript']],
  ['/static/shared/draft-check.js', ['shared/draft-check.js','text/javascript']],
  ['/shared/chat-approval.js', ['shared/chat-approval.js','text/javascript']],
  // 共通部品は /shared/ と /static/ の両方から相対パスで読まれる。
  ['/shared/signoff.js', ['shared/signoff.js','text/javascript']],
  ['/static/shared/signoff.js', ['shared/signoff.js','text/javascript']],
  ['/shared/attachments.js', ['shared/attachments.js','text/javascript']],
  ['/static/pages/projects/setup.js', ['pages/projects/setup.js','text/javascript']],
  ['/static/pages/projects/git-selection.js', ['pages/projects/git-selection.js','text/javascript']],
  ['/static/pages/tasks/branches.js', ['pages/tasks/branches.js','text/javascript']],
  ['/static/pages/tasks/branch-tree.js', ['pages/tasks/branch-tree.js','text/javascript']],
  ['/shared/nav.js', ['layouts/nav.js', 'text/javascript']],
  ['/shared/nav.css', ['styles/nav.css', 'text/css']],
  ['/static/components/project-selector.js', ['components/project-selector.js', 'text/javascript']],
  ['/ai-rules.html', ['pages/ai-rules/ai-rules.html', 'text/html']],
  ['/ai-rules.js', ['pages/ai-rules/ui.js', 'text/javascript']],
  ['/static/pages/ai-rules/view.js', ['pages/ai-rules/view.js', 'text/javascript']],
  ['/static/pages/ai-rules/ui.css', ['pages/ai-rules/ui.css', 'text/css']],
  ['/static/pages/settings/ui.js', ['pages/settings/ui.js','text/javascript']],
  ['/static/pages/settings/backup.js', ['pages/settings/backup.js','text/javascript']],
  ['/static/pages/settings/profile.js', ['pages/settings/profile.js','text/javascript']],
  ['/static/pages/settings/ui.css', ['pages/settings/ui.css','text/css']],
  ['/settings', ['pages/settings/settings.html', 'text/html']],
  ['/static/layouts/routes.js', ['layouts/routes.js', 'text/javascript']],
  ['/', ['pages/review/dashboard.html', 'text/html']],
  ['/review', ['pages/review/review.html', 'text/html']],
  ['/dashboard.js', ['assets/dashboard.js', 'text/javascript']],
  ['/dashboard.css', ['assets/dashboard.css', 'text/css']],
  ['/uml-worker.js', ['assets/uml-worker.js', 'text/javascript']],
  ['/static/components/diagram.js', ['components/diagram.js', 'text/javascript']],
  ['/static/components/press-guard.js', ['components/press-guard.js', 'text/javascript']],
  ['/static/pages/uml/generate.js', ['pages/uml/generate.js', 'text/javascript']],
  ['/ui.js', ['pages/review/ui.js', 'text/javascript']],
  ['/ui.css', ['pages/review/ui.css', 'text/css']],
  ['/shared/base.css', ['styles/base.css', 'text/css']],
  ['/static/api/client.js', ['api/client.js', 'text/javascript']],
  ['/static/components/markdown.js', ['components/markdown.js', 'text/javascript']],
  ['/static/utils/dom.js', ['utils/dom.js', 'text/javascript']]
]);
for (const name of ['projects', 'inspection', 'knowledge', 'design', 'uml', 'tasks', 'security', 'testing', 'traceability', 'consistency', 'ai-settings', 'implementation-chat', 'github', 'ledger']) {
  const dir = 'pages/' + name;
  pages.set('/' + name, [dir + '/' + name + '.html', 'text/html']);
  pages.set('/static/' + dir + '/ui.js', [dir + '/ui.js', 'text/javascript']);
  pages.set('/static/' + dir + '/ui.css', [dir + '/ui.css', 'text/css']);
}

export function availablePages(exists=existsSync) {
  return [...pages]
    .filter(([path, [file, type]]) => {
      if(type!=='text/html'||!exists(new URL(file, front)))return false;
      return !['/implementation-chat','/github'].includes(path)||['ui.js','ui.css'].every(asset=>
        exists(new URL('pages'+path+'/'+asset,front)));
    })
    .map(([path]) => path);
}


// serve の処理。自分の PC から接続するための URL を発行し、リクエストを待ち続ける。
export function server(c,port,routes=handlers,apply=applyStep) {
  if(!Number.isInteger(port)||port<0||port>65535)throw new Error('ポート番号は 0〜65535 の整数で指定してください。');
  const token=randomBytes(32).toString('hex');
  const host='127.0.0.1';
  const srv=createServer(async(req,res)=>{
    const origin='http://'+host+':'+srv.address().port;
    const send=(status,type,body)=>{res.writeHead(status,{
      'content-type':type,'cache-control':'no-store','x-content-type-options':'nosniff',
      'content-security-policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      'referrer-policy':'no-referrer','cross-origin-resource-policy':'same-origin'
    });res.end(body);};
    const json=(status,data)=>send(status,'application/json; charset=utf-8',JSON.stringify(data));
    if(req.headers.host!==host+':'+srv.address().port || req.headers['sec-fetch-site']==='cross-site')return json(403,{error:'許可されていない接続です。'});
    try {
      // URLの正規化で未登録の経路を公開しない。クエリはHTML画面だけで許可。
      const pathname=req.url.split('?',1)[0];
      const page=pages.get(pathname);
      const legacyTask=pathname==='/'&&req.url.startsWith('/?taskId=')&&taskUuid.test(req.url.slice('/?taskId='.length));
      const allowQuery=pathname==='/'
        ? legacyTask||workQuery.test(req.url)
        : page?.[1]==='text/html';
      if(req.method==='GET' && page && (allowQuery||pathname===req.url)){
        const [file,type]=legacyTask ? pages.get('/review') : page;
        if(!existsSync(new URL(file,front)))return json(404,{error:'見つかりません。'});
        const content=readFileSync(new URL(file,front));
        // ビルド前は従来の画面を利用できる。
        if((pathname==='/'||pathname==='/review') && ['dashboard.js','dashboard.css'].every(asset=>existsSync(new URL('assets/'+asset,front)))){
          return send(200,'text/html; charset=utf-8',content.toString().replace('<!-- dashboard -->',
            '<link rel="stylesheet" href="/dashboard.css"><script type="module" src="/dashboard.js"></script>'));
        }
        return send(200,type+'; charset=utf-8',content);
      }
      // 各 API では、URL の # 以降から client.js が取得したトークンを確認する。
      if(req.headers.authorization!=='Bearer '+token)return json(403,{error:'この画面をサーバーが表示した URL から開いてください。'});
      if(req.method==='GET'&&req.url==='/api/pages')return json(200,availablePages());
      if(req.method==='GET'&&req.url==='/api/state')return json(200,reviewState(c));
      if(req.method==='GET'&&['/api/diff/staged','/api/diff/unstaged'].includes(req.url)){
        return json(200,reviewDiff(c,req.url.endsWith('/staged')));
      }
      if(req.method==='GET'&&req.url==='/api/report')return send(200,'text/markdown; charset=utf-8',summary(c));
      const method=req.method;
      const url=new URL(req.url,origin);
      const name=/^\/api\/([^/]+)(?:\/|$)/.exec(url.pathname)?.[1];
      if(name==='github' && (url.origin!==origin||pathname!==url.pathname||
        (req.headers.origin!==undefined&&req.headers.origin!==origin)))return json(403,{error:'同じローカル画面から操作してください。'});
      const route=routes.get(name);
      const handle=name==='tasks'&&route ? args=>route({...args,session:srv}) : route;
      const applying=req.url==='/api/apply';
      const attachment=url.pathname==='/api/attachments';
      let body;
      const tooLarge=limit=>json(413,{error:'送信上限は'+limit+'バイトです。'});
      if(attachment && method==='GET'){
        const data=await attachments(c,url);
        if(Buffer.isBuffer(data)){
          res.setHeader('Content-Disposition','attachment');
          return send(200,'application/octet-stream',data);
        }
        return json(200,data);
      }
      if(method==='POST'&&(applying||handle||attachment)){
        const type=attachment?'application/octet-stream':'application/json';
        if(req.headers.origin!==origin || (req.headers['content-type']??'').split(';')[0]!==type)return json(403,{error:'同じローカル画面から操作してください。'});
        const path=url.pathname;
        const limit=streamLimit(path);
        if(Number(req.headers['content-length'])>limit)return tooLarge(limit);
        let n=0; const chunks=[];
        for await(const x of req){n+=x.length;if(n>limit)return tooLarge(limit);chunks.push(x);}
        const bytes=Buffer.concat(chunks);
        if(attachment)return json(200,await attachments(c,url,bytes));
        try {
          body=parseJSON(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
        } catch {
          return json(400,{error:'JSONの形式が不正です。'});
        }

        const allowed=jsonLimit(c,path,body,n);
        if(n>allowed)return tooLarge(allowed);
        if(applying && body?.approved===true && typeof body.id==='string' && typeof body.hash==='string'){
          // 表示時の選択情報は一組で渡す。送信時点の値で補完しない。
          const {activeProjectId,gitRoot,selectionRevision}=body;
          if(['activeProjectId','gitRoot','selectionRevision'].some(key=>Object.hasOwn(body,key))&&(
            !(activeProjectId===null||(typeof activeProjectId==='string'&&activeProjectId.trim()))||
            typeof gitRoot!=='string'||!gitRoot.trim()||
            !Number.isSafeInteger(selectionRevision)||selectionRevision<0
          ))return json(409,{error:'作業対象を再確認してください。'});
        }
        if(applying){
          const {id,hash,approved}=body??{};
          if(approved!==true||typeof id!=='string'||typeof hash!=='string')return json(400,{error:'明示的な承認が必要です。'});
          return json(200,{applied:apply(c,id,hash,body)});
        }
      }
      if(handle&&(method==='GET'||method==='POST')){
        const result=await inSession(()=>handle(['github','draft-check','uml','conflicts'].includes(name)?{c,method,url,body,session:srv}:{c,method,url,body,registrationId:req.headers['x-registration-id']}));
        if(result!==undefined)return json(200,result);
      }
      return json(404,{error:'見つかりません。'});
    } catch(e){
      if(req.url==='/api/ai-rules/instructions?consult'){
        const { ConsultationError } = await import('./consult.mjs');
        if(e instanceof ConsultationError)
          return json(e.event.reason==='unexpected'?500:409,{error:e.message,consultation:e.event});
        return json(500,{error:'相談の状態を確認できません。'});
      }
      return json(409,{error:e.message,...(e.unsettled?{unsettled:true,files:e.files}:{})});
    }
  });
  const inSession = aiSession(srv);
  srv.on('error',e=>{
    const reason={EADDRINUSE:'使用中です',EACCES:'使用する権限がありません'}[e.code];
    console.error(reason?'ポート '+port+' は'+reason+'。別の番号を指定するか、省略して自動で選んでください。':'サーバーを起動できません: '+e.message);
    process.exitCode=1;
  });
  srv.listen(port,host,()=>console.log('Dashboard: http://'+host+':'+srv.address().port+'/#'+token));
  return srv;
}
