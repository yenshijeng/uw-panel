(function(){
if(window.UWL)return;
var URL_='https://yenshijeng.github.io/uw-panel/',SEEN='uw.embed.seen.v1',UIK='uw.embed.ui.v1',OPN='[['+'UWS]]',CLS='[['+'/UWS]]';
function lg(k){try{return localStorage.getItem(k)}catch(e){return null}}
function ls(k,v){try{localStorage.setItem(k,v)}catch(e){}}
function djb(s){var h=5381;for(var i=0;i<s.length;i++)h=((h<<5)+h+s.charCodeAt(i))>>>0;return h}
var waiting=false,wStart=0,gseen=0,ROLE=new window.URL(location.href).searchParams.get('roleId'),L0=window.luna,timer=null,gone=false,away=false,seen={},order=[],open=lg(UIK)==='open',frame=null,root=null,stat='待命',hint='',pend=0,storySig='',userCnt=-1,ready=false,wait={},armed=null;
try{order=JSON.parse(lg(SEEN)||'[]')}catch(e){order=[]}
order.forEach(function(k){seen[k]=1});
function mark(k){if(seen[k])return;seen[k]=1;order.push(k);if(order.length>300)delete seen[order.shift()];ls(SEEN,JSON.stringify(order))}
var CSS='#uw-root{position:fixed;z-index:9999;left:0;top:0;width:100%;height:100%;display:flex;flex-direction:column;background:#0d1824;overflow:hidden;font:14px/1.5 sans-serif}'+
'#uw-root:not(.uw-min):not(.uw-fit){padding-bottom:env(safe-area-inset-bottom,0px)}#uw-root:not(.uw-fit) .uw-hd{padding-top:calc(4px + env(safe-area-inset-top,0px));padding-left:calc(10px + env(safe-area-inset-left,0px));padding-right:calc(10px + env(safe-area-inset-right,0px))}'+
'#uw-root *{box-sizing:border-box}#uw-root.uw-min{width:auto;height:auto;left:auto;right:10px;background:none;border:0;top:auto;bottom:120px;overflow:visible}'+
'.uw-hd{display:flex;align-items:center;gap:8px;padding:4px 10px;background:#13212f;color:#d2a94e;border-bottom:1px solid #2c4459}.uw-hd b{white-space:nowrap}.uw-hd span{flex:1;font-size:12px;color:#9fb0bf;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}'+
'.uw-x{background:#182a3b;border:1px solid #2c4459;color:#e8ecf3;border-radius:6px;min-width:40px;height:32px;padding:0 10px;font-size:14px;cursor:pointer}'+
'#uw-root iframe{flex:1;width:100%;border:0;background:#0d1824}'+
'.uw-fab{min-width:58px;height:58px;padding:0 6px;border-radius:29px;background:#13212f;border:2px solid #d2a94e;color:#d2a94e;font-size:22px;cursor:pointer;line-height:1;position:relative}.uw-fab small{display:block;font-size:10px;color:#e8ecf3}.uw-fab i{position:absolute;right:-4px;top:-4px;min-width:20px;height:20px;border-radius:10px;background:#e2705f;color:#fff;font:bold 12px/20px sans-serif;font-style:normal;text-align:center;padding:0 4px}'+
'.uw-fab.uw-spin{animation:uwp 1.1s ease-in-out infinite}@keyframes uwp{0%,100%{box-shadow:0 0 0 0 rgba(210,169,78,.7)}50%{box-shadow:0 0 0 10px rgba(210,169,78,0)}}.uw-hd span.uw-w{color:#ffd479}'+
'#uw-root.uw-fit{border-radius:16px;box-shadow:0 0 0 1px #2c4459}'+
'@media (max-width:700px){#uw-root.uw-min{right:10px;bottom:calc(90px + env(safe-area-inset-bottom,0px))}}';
function inputEl(){var a=[].slice.call(document.querySelectorAll('textarea.uni-textarea-textarea'));return a.filter(function(el){return el.offsetParent!==null||el.getClientRects().length>0})[0]||a[0]||null}
function fit(){if(!root)return;var r=null;if(open&&innerWidth>=900){try{var ta=inputEl(),m=document.querySelector('[data-lt="message"],.message-item');if(ta&&m){var a=ta;while(a&&!a.contains(m))a=a.parentElement;if(a&&a!==document.body&&a!==document.documentElement){var q=a.getBoundingClientRect();if(q.width>=480&&q.height>=300&&(q.left>=40||q.width<=innerWidth*0.92))r=q}}}catch(e){}}
var s=root.style;if(r){if(root.className.indexOf('uw-fit')<0)root.className+=' uw-fit';s.left=Math.round(r.left)+'px';s.top=Math.round(r.top)+'px';s.width=Math.round(r.width)+'px';s.height=Math.round(r.height)+'px'}else{s.left=s.top=s.width=s.height=''}}
function ui(){if(!root)return;root.className=open?'':'uw-min';
var hd=root.querySelector('.uw-hd'),fab=root.querySelector('.uw-fab');
if(hd)hd.style.display=open?'flex':'none';
if(frame)frame.style.display=open?'block':'none';
try{fit()}catch(e){}
var sec=waiting?Math.floor((Date.now()-wStart)/1000):0;
if(fab){fab.style.display=open?'none':'block';fab.className='uw-fab'+((waiting||hint)?' uw-spin':'');fab.innerHTML=(waiting?'⏳<small>'+sec+'s</small>':'⚓<small>'+(hint||'航海')+'</small>')+(pend?'<i>'+pend+'</i>':'')}
var s=root.querySelector('.uw-st');if(s){s.textContent=waiting?'⏳ '+(sec<20?'AI 回覆中… ':sec<60?'回應較慢，仍在等待… ':'等待很久了，可能卡住（可重新整理確認）… ')+sec+' 秒':stat;s.className='uw-st'+(waiting?' uw-w':'')}}
function wOn(){if(waiting)return;waiting=true;wStart=Date.now();ui();send({t:'busy',on:true})}
function wOff(){if(!waiting)return;waiting=false;ui();send({t:'busy',on:false})}
function setOpen(v){open=v;ls(UIK,v?'open':'min');if(v)pend=0;ui()}
function send(m){try{frame.contentWindow.postMessage(Object.assign({uw:1},m),'*')}catch(e){}}
function fill(text,go,keep){var ta=inputEl();
if(!ta){try{navigator.clipboard.writeText(text)}catch(e){}return '找不到聊天輸入框，已改為複製到剪貼簿，請自行貼上'}
Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(ta,text);
ta.dispatchEvent(new Event('input',{bubbles:true}));
if(go){var clk=function(){var b=document.querySelector('[data-lt="send"]');if(b)b.click()};setTimeout(function(){clk();setTimeout(function(){try{if(ta.isConnected&&ta.value===text){clk();setTimeout(function(){try{if(ta.isConnected&&ta.value===text)send({t:'fillres',s:'沒有自動送出，內容已在聊天輸入框，請按送出'})}catch(e){}},1200)}}catch(e){}},1200)},150);if(!keep)setOpen(false);return keep?'已送出':'已送出，回到聊天'}
if(!keep)setOpen(false);return '已填入輸入框，請按送出'}
var RX=/"protocol"\s*:\s*"uw\/v1"/;
function scan(){if(!ready)return;
var nodes=[].slice.call(document.querySelectorAll('pre code,.uw-ev')).filter(function(c){return !root.contains(c)});
nodes.forEach(function(c){var t=c.textContent||'';if(!RX.test(t)||t.indexOf(OPN)>=0)return;
var mm=c.closest('.message-item,[data-lt="message"]'),hd=mm?(mm.textContent||'').replace(/\s+/g,'').slice(0,160):'',k=djb(t)+':'+t.length+':'+djb(hd);if(seen[k]||wait[k])return;wait[k]=1;var full=mm?(mm.innerText||''):'';send({t:'events',id:k,text:t,reply:full.slice(0,6000)})})}
function blkTxt(el){var c=el.cloneNode(true);[].forEach.call(c.querySelectorAll('br'),function(b){b.replaceWith('\n')});return (c.textContent||'').replace(/\n{3,}/g,'\n\n').trim()}
function isDlg(t){return /^[「『][^」』]*[」』](?![\s\S])/.test(t)||/^[^\s：:「」]{1,10}[：:]\s*[「『]/.test(t)}
function parseMsg(item){var rt=item.querySelector('.message-bubble')||item,out=[];
var els=rt.querySelectorAll('p,hc-btn,hc-collapse,.hc-hr,li');
[].forEach.call(els,function(el){var tg=el.tagName;
if(el.closest('pre,.uw-ev,hc-form,.action-buttons,.message-actions,.thinking-panel,#uw-root'))return;
if(tg!=='HC-COLLAPSE'&&el.closest('hc-collapse'))return;
if(tg!=='HC-BTN'&&el.closest('hc-btn'))return;
if(tg==='HC-BTN'){var t=blkTxt(el);if(t)out.push({k:'btn',s:(el.getAttribute('send')||t),t:t});return}
if(tg==='HC-COLLAPSE'){out.push({k:'col',h:el.getAttribute('title')||'',t:blkTxt(el)});return}
if(el.classList.contains('hc-hr')){out.push({k:'hr'});return}
if(el.classList.contains('hc-h1'))return;
var t2=blkTxt(el);if(!t2)return;
var c=el.classList,k=c.contains('hc-st')?'st':c.contains('hc-d')?'d':c.contains('hc-p')?'p':isDlg(t2)?'d':'p';out.push({k:k,t:t2})});
if(!out.length){var tx=(rt.innerText||'').trim();if(tx)tx.split(/\n+/).forEach(function(l){l=l.trim();if(l)out.push({k:isDlg(l)?'d':'p',t:l})})}
return out}
function storyScan(){if(!ready)return;
var items=[].slice.call(document.querySelectorAll('.message-item.is-ai.ai-message,[data-lt="message"][data-lt-role="ai"]')).filter(function(m){return !m.classList.contains('is-system-only')&&!m.classList.contains('summary-message')&&!root.contains(m)});
var m=items[items.length-1];if(!m)return;
var bl=parseMsg(m);if(!bl.length)return;
var sig=djb(JSON.stringify(bl))+':'+bl.length+':'+items.length;
if(sig!==storySig){storySig=sig;send({t:'story',id:sig,blocks:bl,busy:waiting})}}
function userWatch(){var n=document.querySelectorAll('.message-item.is-user,[data-lt="message"][data-lt-role="user"]').length;
if(userCnt<0){userCnt=n;return}
if(userCnt===0&&n>0&&!open)setOpen(true);userCnt=n}
function cvWalkV(vn,d,o){if(!vn||d>400||typeof vn!=='object')return;if(vn.component){cvWalkI(vn.component,d+1,o);return}if(vn.suspense&&vn.suspense.activeBranch)cvWalkV(vn.suspense.activeBranch,d+1,o);if(Array.isArray(vn.children))for(var i=0;i<vn.children.length;i++)cvWalkV(vn.children[i],d+1,o)}
function cvWalkI(ins,d,o){if(!ins||d>400)return;var n=ins.type&&(ins.type.name||ins.type.__name);if(n==='rw-chatDetail'&&ins.props&&ins.props.conversationId)o.push(ins);cvWalkV(ins.subTree,d+1,o)}
function convVue(){try{var a=document.querySelector('#app'),r=a&&a.__vue_app__&&a.__vue_app__._instance;if(!r)return '';var o=[];cvWalkI(r,0,o);if(!o.length)return '';var v=o.filter(function(x){var el=x.subTree&&x.subTree.el;return el&&el.isConnected&&(!el.getClientRects||el.nodeType!==1||el.getClientRects().length>0)});var id=String((v[v.length-1]||o[o.length-1]).props.conversationId);if(id)window.__mbcVueLast=id;return id}catch(e){return ''}}
function netHook(){if(window.__mbcNetHook)return;window.__mbcNetHook=1;var P=XMLHttpRequest.prototype,O=P.open,S=P.send,re=/conversation[_-]?id["']?\s*[:=]\s*["']?([0-9a-f-]{36})/i;function rec(id){if(id){var cv=convVue()||window.__mbcVueLast||'';window.__mbcNet={id:id,vue:cv,at:Date.now()}}}P.open=function(m,u){this.__mbcu=String(u||'');return O.apply(this,arguments)};P.send=function(b){var x=this,u=x.__mbcu||'';try{if(u.indexOf('/role/loadConversation')>=0){var m=(u+' '+(typeof b==='string'?b:'')).match(re);if(m)rec(m[1])}else if(u.indexOf('/conversation/saveAndStartNew')>=0){x.addEventListener('load',function(){try{var t=String(x.responseText||''),j=JSON.parse(t),d=j&&(j.data||j.result)||{},id=d.conversationId||(t.match(re)||[])[1];rec(id)}catch(e){}})}}catch(e){}return S.apply(this,arguments)}}
function convId(){var v=convVue(),n=window.__mbcNet;if(n&&n.id&&n.vue===v)return n.id;return v}
var cvLast=null,cvPrev='',cvN=0;function convWatch(force){if(!ready)return;var ai=document.querySelectorAll('.message-item.is-ai,[data-lt="message"][data-lt-role="ai"]').length;if(!ai)return;var id=convId(),u=document.querySelectorAll('.message-item.is-user,[data-lt="message"][data-lt-role="user"]').length,k=id+'|'+(u>0?1:0);if(k!==cvPrev){cvPrev=k;cvN=0}cvN++;if(cvN<2)return;if(!force&&k===cvLast)return;cvLast=k;send({t:'conv',id:id,u:u})}
function onMsg(e){var d=e.data;if(!d||d.uw!==1||!frame||e.source!==frame.contentWindow)return;
if(d.t==='hello'){ready=true;send({t:'stat',s:stat});cvLast=null;storySig='';setTimeout(storyScan,300);setTimeout(function(){convWatch(true)},1200)}
else if(d.t==='min')setOpen(false);
else if(d.t==='hint'){hint=d.s||'';ui()}
else if(d.t==='want'){if(d.open&&!open)setOpen(true)}
else if(d.t==='fill')send({t:'fillres',s:fill(d.text,d.send,d.keep)});
else if(d.t==='arm'){armed=d.off?null:{text:String(d.text||''),tail:d.tail||''}}
else if(d.t==='ingested'){delete wait[d.id];
if(d.status==='later')return;
if(d.status==='nosave'){stat='有新的資料，請先在面板建立船長';ui();return}
mark(d.id);var n=new Date();stat='最近更新 '+('0'+n.getHours()).slice(-2)+':'+('0'+n.getMinutes()).slice(-2)+(d.msg?'｜'+d.msg:'');
send({t:'stat',s:stat});if(!open&&d.notify!==false)pend++;ui()}}
window.addEventListener('message',onMsg);window.addEventListener('resize',function(){try{fit()}catch(e){}});
function dispose(){if(gone)return;gone=true;clearInterval(timer);window.removeEventListener('message',onMsg);armed=null;try{if(L0&&L0.beforeSend)L0.beforeSend(null)}catch(e){}try{root&&root.remove()}catch(e){}if(window.UWL&&window.UWL.dispose===dispose)delete window.UWL}
var st=document.createElement('style');st.textContent=CSS;document.head.appendChild(st);
root=document.createElement('div');root.id='uw-root';
root.innerHTML='<div class="uw-hd"><b>⚓ 航海日誌</b><span class="uw-st"></span><button class="uw-x" data-a="min">回聊天</button></div><button class="uw-fab" data-a="open"></button>';
frame=document.createElement('iframe');frame.setAttribute('title','uw-panel');frame.setAttribute('allow','autoplay; encrypted-media');frame.src=URL_+(URL_.indexOf('?')<0?'?':'&')+'_='+Date.now();
root.insertBefore(frame,root.querySelector('.uw-fab'));
root.addEventListener('click',function(e){var a=e.target.closest('[data-a]');if(!a)return;setOpen(a.dataset.a==='open')});
document.body.appendChild(root);ui();try{netHook()}catch(e){}
window.UWL={ver:'1.0',dispose:dispose};
try{if(window.luna){
if(typeof luna.beforeSend==='function')luna.beforeSend(function(t){try{
if(typeof t!=='string'||!t.trim()||t.indexOf(OPN)>=0)return t;
var A=armed;if(!A||!A.text)return t;
var out=t+'\n\n'+OPN+A.text+CLS+A.tail;send({t:'consumed'});wOn();return out}catch(e){return t}});
if(typeof luna.on==='function')luna.on('dispose',dispose);
if(typeof luna.on==='function')try{luna.on('conversation:switch',function(){cvLast=null;setTimeout(function(){convWatch(true)},600)})}catch(e){}
if(typeof luna.on==='function')luna.on('message:done',function(){wOff();setTimeout(function(){try{scan();storyScan()}catch(e){}},300)})}}catch(e){}
function thinking(){try{var L=document.querySelectorAll('uni-text span');for(var i=L.length-1;i>=0;i--){if((L[i].textContent||'').trim()==='思考'+'中')return true}}catch(e){}return false}
timer=setInterval(function(){try{var r=new window.URL(location.href).searchParams.get('roleId');if(r&&ROLE&&r!==ROLE){dispose();return}if(!r){if(!away){away=true;if(root)root.style.display='none'}return}if(away){away=false;if(root)root.style.display='';cvLast=null;storySig='';userCnt=-1;try{ui()}catch(e){}}fit();if(!root.isConnected){dispose();return}var g=document.body.innerText.indexOf('正在'+'回覆')>=0||thinking()||!!document.querySelector('[data-lt="send"].is-stop');if(g){gseen=Date.now();wOn()}else if(waiting&&Date.now()-gseen>2500&&Date.now()-wStart>3000)wOff();if(waiting)ui();if(!document.hidden){scan();storyScan();userWatch();convWatch()}}catch(e){}},1000);
})();
