(function(){
  "use strict";
  var $=function(id){return document.getElementById(id)};
  var icons={
    play:'<path d="m8 5 11 7-11 7V5Z"/>',
    tv:'<rect x="3" y="7" width="18" height="13" rx="2"/><path d="m8 3 4 4 4-4"/>',
    star:'<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9L12 3Z"/>',
    mountain:'<path d="m2 20 8-14 4 7 3-4 5 11H2Z"/><path d="m17 3 .6 1.4L19 5l-1.4.6L17 7l-.6-1.4L15 5l1.4-.6L17 3Z"/>',
    music:'<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
    waves:'<path d="M4 10v4M8 6v12M12 3v18M16 7v10M20 10v4"/>',
    game:'<path d="M7 7h10c3 0 4.5 3 5 7 .5 4-1.5 6-3.5 4L16 15H8l-2.5 3C3.5 20 1.5 18 2 14c.5-4 2-7 5-7Z"/><path d="M7 9.5v5M4.5 12h5M16 11h.01M18.5 13h.01"/>',
    monitor:'<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>',
    settings:'<circle cx="12" cy="12" r="3"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M4.9 4.9 7 7m10 10 2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/><circle cx="12" cy="12" r="7"/>',
    video:'<rect x="2" y="5" width="14" height="14" rx="3"/><path d="m16 10 6-3v10l-6-3"/>',
    post:'<path d="M4 4l16 16M20 4 4 20"/>',
    calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18m-13 5 3 3 5-5"/>',
    pulse:'<path d="M2 12h5l3-8 4 16 3-8h5"/>'
  };
  function svg(name,fill){return '<svg viewBox="0 0 24 24" fill="'+(fill||'none')+'" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+icons[name]+'</svg>'}
  function el(tag,cls,content){var e=document.createElement(tag);if(cls)e.className=cls;if(content!==undefined)e.innerHTML=content;return e}
  var T=window.tizen||null;
  var APPS=window.COMMAND_DECK_APPS||{};

  /* ---------- Toast ---------- */
  var toastTimer=null;
  function toast(msg,warn){
    var t=$('toast');t.textContent=msg;t.classList.toggle('warn',!!warn);t.classList.add('show');
    clearTimeout(toastTimer);toastTimer=setTimeout(function(){t.classList.remove('show')},4500);
  }

  /* ---------- Tiles ---------- */
  var entertainment=[
    {name:'Netflix',label:'Movies & series',cls:'n-netflix',icon:'play',kind:'app'},
    {name:'YouTube',label:'Videos & live streams',cls:'n-youtube',icon:'play',kind:'app'},
    {name:'Spectrum TV',label:'Live TV',cls:'n-spectrum',icon:'tv',kind:'app'},
    {name:'HBO Max',label:'Movies & originals',cls:'n-hbo',icon:'waves',kind:'app'},
    {name:'Disney+',label:'Family entertainment',cls:'n-disney',icon:'star',kind:'app'},
    {name:'Paramount+',label:'Movies & sports',cls:'n-paramount',icon:'mountain',kind:'app'},
    {name:'Spotify',label:'Music & podcasts',cls:'n-spotify',icon:'music',kind:'app'}
  ];
  var setup=[
    {name:'PlayStation',label:'HDMI',cls:'s-ps',icon:'game',kind:'hdmi'},
    {name:'Mac Mini / Elgato',label:'HDMI',cls:'s-mac',icon:'monitor',kind:'hdmi'},
    {name:'USB Music',label:'Music from your USB drive',cls:'s-music',icon:'music',kind:'usb'},
    {name:'Settings',label:'TV preferences',cls:'',icon:'settings',kind:'settings'}
  ];
  var business=[
    {name:'Terrence AI Hub',icon:'video',color:'#ff6b6b',key:'hub'},
    {name:'@CryptoMentionss',icon:'post',color:'#6ee7f2',key:'x'},
    {name:'Today',icon:'calendar',color:'#00e5a0',key:'today'},
    {name:'Creignificent pulse',icon:'pulse',color:'#ffd93d',key:'pulse'}
  ];

  var rows=[[],[],[],[],[]];
  function register(btn,row,data){
    btn.type='button';btn.classList.add('focusable');btn.tabIndex=-1;
    btn._data=data;btn._row=row;
    btn.setAttribute('aria-label',data.name+(data.label?' — '+data.label:''));
    rows[row].push(btn);btn._col=rows[row].length-1;
    btn.addEventListener('click',function(){focusTile(btn);openTile(btn)});
    btn.addEventListener('focus',function(){if(current!==btn)setVisual(btn)});
    return btn;
  }

  var rowA=el('div','setup-row'),rowB=el('div','setup-row');
  $('setupGrid').appendChild(rowA);$('setupGrid').appendChild(rowB);
  setup.forEach(function(d,i){
    var b=el('button','setup-tile '+d.cls,'<span class="s-icon">'+svg(d.icon)+'</span><span><span class="s-name"></span><span class="s-label"></span></span>');
    b.querySelector('.s-name').textContent=d.name;b.querySelector('.s-label').textContent=d.label;
    (i<2?rowA:rowB).appendChild(register(b,i<2?0:1,d));
  });

  entertainment.forEach(function(d,i){
    var b=el('button','ent '+d.cls,'<span class="ent-top"><span class="ent-index">0'+(i+1)+'</span><span class="ent-symbol '+(d.cls==='n-youtube'?'yt-badge':'')+'">'+svg(d.icon)+'</span></span><span><span class="ent-name"></span><span class="ent-label"></span><span class="ent-preview"><span class="okkey">OK</span><span class="pv"></span></span></span>');
    b.querySelector('.ent-name').textContent=d.name;b.querySelector('.ent-label').textContent=d.label;b.querySelector('.pv').textContent='Open '+d.name;
    $('entRow').appendChild(register(b,2,d));
  });
  var ytb=document.querySelector('.yt-badge svg');if(ytb){ytb.setAttribute('stroke','#fff');ytb.setAttribute('fill','#fff')}
  var ybadge=document.querySelector('.yt-badge');if(ybadge)ybadge.style.color='#fff';

  business.forEach(function(d){
    var b=el('button','biz','<span class="biz-title"><span class="b-icon">'+svg(d.icon)+'</span><span class="btitle" role="heading" aria-level="2"></span><span class="badge"></span></span><span class="biz-body"></span><span class="biz-open"></span>');
    b.style.setProperty('--c',d.color);
    b.querySelector('.btitle').textContent=d.name;
    d.kind='card';
    d.btn=b;
    $('bizCards').appendChild(register(b,3,d));
  });
  rows=rows.filter(function(r){return r.length});
  var cbEntry=$('cbEntry');
  if(cbEntry){
    cbEntry._data={name:'Contract Board',label:'SAM.gov opportunities',preview:'SAM.gov opportunities',icon:'calendar',kind:'contracts'};
    cbEntry._row=rows.length;cbEntry._col=0;cbEntry.tabIndex=-1;
    rows.push([cbEntry]);
    cbEntry.addEventListener('click',function(){focusTile(cbEntry);openTile(cbEntry)});
    cbEntry.addEventListener('focus',function(){if(current!==cbEntry)setVisual(cbEntry)});
  }
  var boEntry=$('boEntry');
  if(boEntry&&cbEntry){
    boEntry._data={name:'Business Operations',label:'Income lanes',preview:'Income lanes',icon:'calendar',kind:'bizops'};
    boEntry.tabIndex=-1;
    rows[rows.length-1]=[boEntry,cbEntry];
    boEntry._row=cbEntry._row;boEntry._col=0;cbEntry._col=1;
    boEntry.addEventListener('click',function(){focusTile(boEntry);openTile(boEntry)});
    boEntry.addEventListener('focus',function(){if(current!==boEntry)setVisual(boEntry)});
  }
  rows.forEach(function(r,i){r.forEach(function(b){b._row=i})});

  var current=null;
  function setVisual(btn){
    if(current){current.classList.remove('focused');current.tabIndex=-1;var old=current.querySelector('.s-label');if(old)old.textContent=current._data.label;}
    current=btn;btn.classList.add('focused');btn.tabIndex=0;
    var d=btn._data;
    $('heroText').textContent=d.name+' · '+(d.label||d.preview);
    $('coreIcon').innerHTML=icons[d.icon]||icons.play;
    var label=btn.querySelector('.s-label');
    if(label && d.name==='Settings')label.textContent='OK · Display and sound';
  }
  function focusTile(btn){setVisual(btn);btn.focus({preventScroll:true});}

  function center(b){var r=b.getBoundingClientRect();return r.left+r.width/2}
  function move(dir){
    if(!current)return;
    var r=current._row,c=current._col,next=null;
    if(dir==='left'||dir==='right'){
      var nc=c+(dir==='left'?-1:1);
      if(nc>=0&&nc<rows[r].length)next=rows[r][nc];
    }else{
      var nr=r+(dir==='up'?-1:1);
      if(nr>=0&&nr<rows.length){
        var x=center(current),best=Infinity;
        rows[nr].forEach(function(b){var dist=Math.abs(center(b)-x);if(dist<best){best=dist;next=b}});
      }
    }
    if(next)focusTile(next);
  }

  /* ---------- Dialog ---------- */
  var modal=$('modal'),modalMode='info';
  function showDialog(title,body,mode){
    modalMode=mode||'info';
    $('modalBody').classList.toggle('bn-dialog',title==='Creignificent pulse'&&!!(window.BusinessNumbers&&BusinessNumbers.configured()));
    $('modalTitle').textContent=title;
    $('modalBody').textContent=body;
    var hint=modal.querySelector('.closehint');
    hint.textContent=modalMode==='exit'?'Left / Right to choose · OK to confirm · Back to stay':'Press Back or OK to return';
    var old=modal.querySelector('.actions');if(old)old.remove();
    if(modalMode==='exit'){
      var a=el('div','actions');
      var stay=el('button','ctl primary focusable focused','Stay');stay.type='button';stay.id='exitStay';
      var quit=el('button','ctl focusable','Exit');quit.type='button';quit.id='exitQuit';
      a.appendChild(stay);a.appendChild(quit);modal.querySelector('.dialog').appendChild(a);
      exitChoice=0;
    }
    modal.classList.add('open');
  }
  var exitChoice=0;
  function setExitChoice(i){exitChoice=i;$('exitStay').classList.toggle('focused',i===0);$('exitQuit').classList.toggle('focused',i===1);}
  function closeDialog(){modal.classList.remove('open');modalMode='info';if(current)current.focus({preventScroll:true})}
  function exitApp(){
    try{ if(T&&T.application&&T.application.getCurrentApplication){T.application.getCurrentApplication().exit();return;} }catch(e){}
    toast('Close the app with the Home button on your remote.');
  }

  /* ---------- Launch apps ---------- */
  /* TizenBrew fallback: ask the TV's own local control service to open the app.
     Tries the remote-control WebSocket (what Samsung's phone remote apps use) on
     loopback and on the TV's LAN address, plus the REST call. The TV may ask once
     to allow "CREIGNIFICENT Command Deck"; choose Allow. */
  var TV_HOSTS=['127.0.0.1','192.168.1.189'];
  var WS_NAME=btoa('CREIGNIFICENT Command Deck');
  function wsLaunch(host,appId,done){
    var ws,finished=false;
    function fin(r){ if(finished)return; finished=true; try{ws&&ws.close()}catch(e){} done(r); }
    try{ ws=new WebSocket('ws://'+host+':8001/api/v2/channels/samsung.remote.control?name='+WS_NAME); }
    catch(e){ fin('ws-err'); return; }
    var t=setTimeout(function(){ fin('ws-timeout'); },8000);
    ws.onmessage=function(ev){
      var m; try{ m=JSON.parse(ev.data) }catch(e){ return; }
      if(m.event==='ms.channel.connect'){
        try{
          ws.send(JSON.stringify({method:'ms.channel.emit',params:{event:'ed.apps.launch',to:'host',data:{appId:appId,action_type:'DEEP_LINK'}}}));
          ws.send(JSON.stringify({method:'ms.channel.emit',params:{event:'ed.apps.launch',to:'host',data:{appId:appId,action_type:'NATIVE_LAUNCH'}}}));
        }catch(e){}
        setTimeout(function(){ clearTimeout(t); fin('ws-sent'); },1500);
      } else if(m.event==='ms.channel.unauthorized'){ clearTimeout(t); fin('ws-denied'); }
    };
    ws.onerror=function(){ clearTimeout(t); fin('ws-err'); };
  }
  function restLaunch(name,ids,svcNote){
    if(!ids.length){launchFailed(name);return;}
    var id=ids[0],log=['tizen:'+(T&&T.application?'yes':'no')];
    if(svcNote)log.push(svcNote);
    toast('Opening '+name+'...',false);
    var restFailed=0,wsDone=false,wsSucceeded=false,reportedFailure=false;
    function reportFailure(){
      if(wsDone&&!wsSucceeded&&restFailed===TV_HOSTS.length&&!reportedFailure){
        reportedFailure=true;
        toast(name+' could not be opened. Make sure it is installed from the Samsung App Store, or open it from the TV Home screen. ('+log.join(' ')+')',true);
      }
    }
    function onRestFailure(){restFailed++;reportFailure();}
    TV_HOSTS.forEach(function(h){
      var request=null;
      try{ if(typeof fetch==='function') request=fetch('http://'+h+':8001/api/v2/applications/'+encodeURIComponent(id),{method:'POST',mode:'no-cors'}); }catch(e){}
      if(request)request.then(function(){},onRestFailure);else restFailed++;
    });
    var pending=TV_HOSTS.length;
    TV_HOSTS.forEach(function(h){
      wsLaunch(h,id,function(r){
        log.push((h==='127.0.0.1'?'local':'lan')+':'+r);
        if(r==='ws-sent')wsSucceeded=true;
        if(--pending===0){
          wsDone=true;
          toast('Opening '+name+' ('+log.join(' ')+')',false);
          reportFailure();
        }
      });
    });
  }

  /* TizenBrew helper service (service/service.js, started by TizenBrew because
     package.json names it in "serviceFile"). The module page has no Tizen APIs,
     so the page asks the service on 127.0.0.1:18103 and the service opens the
     app. Only used when the page is served by TizenBrew (127.0.0.1:8081). */
  var SVC='http://127.0.0.1:18103';
  function inTizenBrew(){
    var h=String(location.host||''),p=String(location.pathname||'');
    return h==='127.0.0.1:8081'||h==='localhost:8081'||p.indexOf('/module/')===0;
  }
  function svcRequest(path,done){
    var x,finished=false;
    function fin(err,status,json){ if(finished)return; finished=true; done(err,status,json); }
    try{
      x=new XMLHttpRequest();
      x.open('GET',SVC+path,true);
      x.setRequestHeader('X-Command-Deck','1');
      x.timeout=60000;
      x.onreadystatechange=function(){
        if(x.readyState!==4)return;
        var j=null; try{ j=JSON.parse(x.responseText); }catch(e){}
        if(x.status===0)fin('down',0,null); else fin(null,x.status,j);
      };
      x.ontimeout=function(){ fin('timeout',0,null); };
      x.onerror=function(){ fin('down',0,null); };
      x.send();
    }catch(e){ fin('down',0,null); }
  }
  function clean(s){ return String(s||'').replace(/[^A-Za-z0-9_.:+,\/-]/g,'').slice(0,140); }
  function serviceLaunch(name,ids){
    toast('Opening '+name+'...',false);
    var started=Date.now();
    /* TizenBrew downloads the service when the module opens, so it may not be
       listening yet: keep trying for up to 8 seconds. */
    (function ping(){
      svcRequest('/ping',function(err,status,j){
        if(!err&&status===200&&j&&j.service==='command-deck')return launch();
        if(Date.now()-started<8000)return setTimeout(ping,500);
        restLaunch(name,ids,'svc:'+(err?'down':status));
      });
    })();
    function launch(){
      svcRequest('/launch?app='+encodeURIComponent(name),function(err,status,j){
        var log=['tizen:'+(T&&T.application?'yes':'no')];
        if(!err&&j&&j.ok){
          log.push('svc:ok','via:'+clean(j.via)+(j.unconfirmed?'?':''));
          if(j.log&&j.log.length)log.push(clean(j.log.join(',')));
          toast('Opening '+name+' ('+log.join(' ')+')',false);
          return;
        }
        var note='svc:'+(err?err:(j&&j.error?clean(j.error):status));
        if(j&&j.log&&j.log.length)note+='['+clean(j.log.join(','))+']';
        restLaunch(name,ids,note);
      });
    }
  }
  function launchApp(name){
    var entry=APPS[name]||{},ids=entry.ids||[];
    if(!T||!T.application||typeof T.application.launch!=='function'||!ids.length){
      if(ids.length&&inTizenBrew()){serviceLaunch(name,ids);return;}
      restLaunch(name,ids);return;
    }
    (function tryNext(i){
      if(i>=ids.length){ if(inTizenBrew()){serviceLaunch(name,ids);return;} restLaunch(name,ids);return; }
      try{
        T.application.launch(ids[i],function(){ $('toast').classList.remove('show'); },function(){ tryNext(i+1); });
      }catch(e){ tryNext(i+1); }
    })(0);
  }
  function launchFailed(name){
    toast(name+' could not be opened. Make sure it is installed from the Samsung App Store, or open it from the TV Home screen.',true);
  }

  /* ---------- HDMI tiles: never switch sources ---------- */
  var HDMI_MSG='Press SOURCE on your remote, then choose HDMI';
  function openHdmi(name){ showDialog(name, HDMI_MSG+'. This dashboard never changes your TV inputs or picture settings.'); }

  function openTile(b){
    var d=b._data;
    if(d.kind==='app')launchApp(d.name);
    else if(d.kind==='hdmi')openHdmi(d.name);
    else if(d.kind==='usb')openUsb();
    else if(d.kind==='contracts'){if(window.ContractBoard)window.ContractBoard.open();}
    else if(d.kind==='bizops'){if(window.PageSwitch)window.PageSwitch.openOps('bizops');}
    else if(d.kind==='settings')showDialog('Settings','Use the Settings button on your TV remote to change TV settings. This dashboard does not change any TV settings.');
    else showDialog(d.name,cardDialogText(d));
  }

  /* ---------- USB Music ---------- */
  var AUDIO_EXT={mp3:1,m4a:1,aac:1,wav:1,flac:1,ogg:1,oga:1};
  var usb=$('usb'),audio=$('audio');
  var tracks=[],trackIndex=-1,usbFocus=[],usbFocusIdx=0,usbOpen=false,scanToken=0;

  function ext(n){var i=n.lastIndexOf('.');return i<0?'':n.slice(i+1).toLowerCase()}
  function titleOf(n){return n.replace(/\.[^.]+$/,'')}

  function listStorages(){
    return new Promise(function(res,rej){
      if(!T||!T.filesystem){res([]);return;}
      try{T.filesystem.listStorages(res,function(e){rej(e)})}catch(e){rej(e)}
    });
  }
  function resolveDir(path){
    return new Promise(function(res,rej){
      try{T.filesystem.resolve(path,res,function(e){rej(e)},'r')}catch(e){rej(e)}
    });
  }
  function listFiles(dir){
    return new Promise(function(res,rej){
      try{dir.listFiles(res,function(e){rej(e)})}catch(e){rej(e)}
    });
  }
  function scanDir(path,depth,out){
    if(depth>4||out.length>=500)return Promise.resolve();
    return resolveDir(path).then(listFiles).then(function(files){
      var chain=Promise.resolve();
      files.forEach(function(f){
        chain=chain.then(function(){
          if(f.isDirectory){ if(f.name.charAt(0)==='.')return; return scanDir(path+'/'+f.name,depth+1,out); }
          if(AUDIO_EXT[ext(f.name)]){ var uri=''; try{uri=f.toURI()}catch(e){} out.push({name:f.name,title:titleOf(f.name),uri:uri,path:path+'/'+f.name}); }
        });
      });
      return chain;
    }).catch(function(){});
  }
  function findUsbTracks(){
    return listStorages().then(function(list){
      var drives=(list||[]).filter(function(s){return s && /^removable_/.test(s.label) && s.state==='MOUNTED'});
      if(!drives.length)return {drive:false,tracks:[]};
      var out=[],chain=Promise.resolve();
      drives.forEach(function(s){chain=chain.then(function(){return scanDir(s.label,0,out)})});
      return chain.then(function(){
        out.sort(function(a,b){return a.path.localeCompare(b.path)});
        return {drive:true,tracks:out};
      });
    });
  }

  function fmt(s){if(!isFinite(s)||s<0)s=0;s=Math.floor(s);var m=Math.floor(s/60),r=s%60;return m+':'+(r<10?'0':'')+r}

  function renderTracks(){
    var list=$('trackList');list.innerHTML='';
    tracks.forEach(function(t,i){
      var row=el('div','track focusable','<span class="tn"></span><span class="tt"></span>');
      row.querySelector('.tn').textContent=(i+1);
      row.querySelector('.tt').textContent=t.title;
      row._track=i;row.setAttribute('role','button');
      list.appendChild(row);
    });
  }
  function buildUsbFocus(){
    usbFocus=[$('btnPrev'),$('btnPlay'),$('btnNext')].concat([].slice.call($('trackList').children));
  }
  function focusUsb(i){
    if(!usbFocus.length)return;
    usbFocusIdx=(i+usbFocus.length)%usbFocus.length;
    usbFocus.forEach(function(e,j){e.classList.toggle('focused',j===usbFocusIdx)});
    var e=usbFocus[usbFocusIdx];
    if(e._track!==undefined){
      var list=$('trackList'),top=e.offsetTop-list.offsetTop;
      if(top<list.scrollTop)list.scrollTop=top;
      else if(top+e.offsetHeight>list.scrollTop+list.clientHeight)list.scrollTop=top+e.offsetHeight-list.clientHeight;
    }
  }
  function updateNow(){
    var t=tracks[trackIndex];
    $('nowTitle').textContent=t?t.title:'--';
    var playing=!audio.paused&&!audio.ended&&trackIndex>=0;
    $('nowState').textContent=trackIndex<0?'Ready':(playing?'Now playing':'Paused');
    $('btnPlay').textContent=playing?'Pause':'▶ Play';
    [].slice.call($('trackList').children).forEach(function(r,i){r.classList.toggle('playing',i===trackIndex)});
  }
  function playTrack(i){
    if(!tracks.length)return;
    trackIndex=(i+tracks.length)%tracks.length;
    var t=tracks[trackIndex];
    try{
      audio.src=t.uri;
      var p=audio.play();
      if(p&&p.catch)p.catch(function(){toast('Could not play "'+t.title+'". The file may be unsupported.',true)});
    }catch(e){toast('Could not play "'+t.title+'".',true)}
    updateNow();
  }
  function togglePlay(){
    if(!tracks.length)return;
    if(trackIndex<0){playTrack(0);return;}
    if(audio.paused){var p=audio.play();if(p&&p.catch)p.catch(function(){})}else audio.pause();
    setTimeout(updateNow,0);
  }
  function usbAction(act){
    if(act==='prev'){ if(tracks.length) playTrack(trackIndex<=0?tracks.length-1:trackIndex-1); }
    else if(act==='next'){ if(tracks.length) playTrack(trackIndex+1); }
    else if(act==='play') togglePlay();
  }
  audio.addEventListener('ended',function(){ if(trackIndex<tracks.length-1)playTrack(trackIndex+1); else {audio.pause();updateNow();} });
  audio.addEventListener('play',updateNow);audio.addEventListener('pause',updateNow);
  audio.addEventListener('error',function(){ if(trackIndex>=0&&audio.getAttribute('src')) toast('Could not play "'+tracks[trackIndex].title+'". The file may be unsupported.',true); });
  audio.addEventListener('timeupdate',function(){
    var d=audio.duration||0;$('prog').style.width=(d?Math.min(100,audio.currentTime/d*100):0)+'%';
    $('tCur').textContent=fmt(audio.currentTime);$('tDur').textContent=fmt(d);
  });
  ['btnPrev','btnPlay','btnNext'].forEach(function(id){$(id).addEventListener('click',function(){usbAction($(id).getAttribute('data-act'))})});
  $('trackList').addEventListener('click',function(e){var r=e.target.closest?e.target.closest('.track'):null;if(r)playTrack(r._track)});

  function showUsbEmpty(driveFound){
    $('usbEmpty').hidden=false;$('usbPlayer').hidden=true;
    $('usbEmpty').firstChild.nodeValue=driveFound?'No music files found on your USB drive':'Plug in your USB drive';
    $('usbSub').textContent=driveFound?'The USB drive is connected, but it has no MP3, M4A, AAC, WAV or FLAC files.':'Music from your USB drive';
  }
  /* Inside TizenBrew the page has no tizen.filesystem, so the helper service
     reads the USB drive and streams the songs (v1.1.1). */
  function findUsbTracksViaService(done){
    if(!inTizenBrew()){done({state:'unavailable'});return;}
    svcRequest('/usb/tracks',function(err,status,j){
      if(err||status!==200||!j||!j.ok||!j.token){done({state:'unavailable'});return;}
      var list=[],src=j.tracks||[];
      for(var i=0;i<src.length;i++){
        var s=src[i];
        list.push({name:String(s.name||''),title:String(s.title||s.name||''),
          uri:SVC+'/usb/stream?id='+encodeURIComponent(String(s.id))+'&t='+encodeURIComponent(String(j.token))});
      }
      done({state:j.drive?(list.length?'ok':'no-music'):'no-drive',drive:!!j.drive,tracks:list});
    });
  }
  function showUsbState(state){
    var empty=$('usbEmpty'),note=$('usbEmptyNote');
    empty.hidden=false;$('usbPlayer').hidden=true;
    var head,sub,small='Use the USB port on the back of the TV. Supported files: MP3, M4A, AAC, WAV, FLAC, OGG.';
    if(state==='no-music'){
      head='USB found but no music files';
      sub='The USB drive is connected, but it has no MP3, M4A, AAC, WAV, FLAC or OGG files.';
    }else if(state==='unavailable'){
      head='Service unavailable';
      sub='The Command Deck helper service is not answering, so the USB drive cannot be read.';
      small='Close TizenBrew completely, open it again, then open Command Deck and try USB Music again.';
    }else{
      head='No USB drive found';
      sub='Plug in your USB drive to the USB port on the back of the TV.';
    }
    empty.firstChild.nodeValue=head;
    $('usbSub').textContent=sub;
    if(note)note.textContent=small;
  }
  function showUsbResult(r){
    tracks=r.tracks||[];trackIndex=-1;
    if(r.state!=='ok'||!tracks.length){showUsbState(r.state==='ok'?'no-music':r.state);usbFocus=[];return;}
    $('usbEmpty').hidden=true;$('usbPlayer').hidden=false;
    $('usbSub').textContent=tracks.length+' track'+(tracks.length===1?'':'s')+' on your USB drive';
    renderTracks();buildUsbFocus();updateNow();focusUsb(1);
  }
  function openUsb(){
    usbOpen=true;usb.classList.add('open');
    $('usbEmpty').hidden=true;$('usbPlayer').hidden=true;
    $('usbSub').textContent='Looking for your USB drive…';
    var token=++scanToken;
    if(!(T&&T.filesystem)){
      findUsbTracksViaService(function(r){
        if(token!==scanToken||!usbOpen)return;
        showUsbResult(r);
      });
      return;
    }
    findUsbTracks().then(function(r){
      if(token!==scanToken||!usbOpen)return;
      tracks=r.tracks;trackIndex=-1;
      if(!r.drive||!tracks.length){showUsbEmpty(r.drive);usbFocus=[];return;}
      $('usbEmpty').hidden=true;$('usbPlayer').hidden=false;
      $('usbSub').textContent=tracks.length+' track'+(tracks.length===1?'':'s')+' on your USB drive';
      renderTracks();buildUsbFocus();updateNow();focusUsb(1);
    }).catch(function(){
      if(token!==scanToken||!usbOpen)return;
      tracks=[];showUsbEmpty(false);usbFocus=[];
    });
  }
  function closeUsb(){
    usbOpen=false;scanToken++;usb.classList.remove('open');
    if(current)current.focus({preventScroll:true});
  }
  function usbKey(dir,ok){
    if(!usbFocus.length)return;
    var e=usbFocus[usbFocusIdx];
    var onControls=usbFocusIdx<3;
    if(dir==='left'&&onControls)focusUsb(Math.max(0,usbFocusIdx-1));
    else if(dir==='right'&&onControls)focusUsb(Math.min(2,usbFocusIdx+1));
    else if(dir==='down'){ if(onControls){ if(usbFocus.length>3)focusUsb(3); } else focusUsb(Math.min(usbFocus.length-1,usbFocusIdx+1)); }
    else if(dir==='up'){ if(!onControls){ if(usbFocusIdx===3)focusUsb(1); else focusUsb(usbFocusIdx-1); } }
    else if(ok){
      if(onControls)usbAction(e.getAttribute('data-act'));
      else playTrack(e._track);
    }
  }

  /* ---------- Remote keys ---------- */
  function registerKeys(){
    if(!T||!T.tvinputdevice||!T.tvinputdevice.registerKey)return;
    ['MediaPlay','MediaPause','MediaPlayPause','MediaStop','MediaTrackNext','MediaTrackPrevious','MediaRewind','MediaFastForward','ColorF0Red','ColorF1Green','ColorF2Yellow','ColorF3Blue'].forEach(function(k){
      try{T.tvinputdevice.registerKey(k)}catch(e){}
    });
  }
  registerKeys();

  document.addEventListener('keydown',function(e){
    var k=e.key,code=e.keyCode;
    var blue=code===406||k==='ColorF3Blue';
    if(window.BusinessOps&&BusinessOps.isOpen()){BusinessOps.key(e);return;}
    if(window.ContractBoard&&ContractBoard.isOpen()){ContractBoard.key(e);return;}
    if(blue&&!usbOpen&&!modal.classList.contains('open')){e.preventDefault();if(window.ContractBoard)ContractBoard.open();return;}
    if(!usbOpen&&!modal.classList.contains('open')&&window.PageSwitch&&PageSwitch.deckColorKey(e))return;
    var dirs={ArrowUp:'up',ArrowDown:'down',ArrowLeft:'left',ArrowRight:'right',Up:'up',Down:'down',Left:'left',Right:'right'};
    var dir=dirs[k]||({37:'left',38:'up',39:'right',40:'down'})[code];
    var ok=k==='Enter'||k===' '||code===13;
    var back=k==='Escape'||k==='Backspace'||k==='BrowserBack'||k==='Back'||k==='GoBack'||code===10009||code===27;

    if(usbOpen){
      e.preventDefault();
      if(back){closeUsb();return;}
      if(code===415||k==='MediaPlay'){if(audio.paused)togglePlay();return;}
      if(code===19||k==='MediaPause'){if(!audio.paused)togglePlay();return;}
      if(code===10252||k==='MediaPlayPause'){togglePlay();return;}
      if(code===413||k==='MediaStop'){audio.pause();try{audio.currentTime=0}catch(x){}updateNow();return;}
      if(code===417||k==='MediaTrackNext'){usbAction('next');return;}
      if(code===412||k==='MediaTrackPrevious'){usbAction('prev');return;}
      if(dir||ok)usbKey(dir,ok&&!e.repeat);
      return;
    }
    if(modal.classList.contains('open')){
      e.preventDefault();
      if(modalMode==='exit'){
        if(back){closeDialog();return;}
        if(dir==='left')setExitChoice(0);
        else if(dir==='right')setExitChoice(1);
        else if(ok&&!e.repeat){ if(exitChoice===1){closeDialog();exitApp();} else closeDialog(); }
        return;
      }
      if(back||ok)closeDialog();
      return;
    }
    if(dir){e.preventDefault();move(dir)}
    else if(ok){e.preventDefault();if(current&&!e.repeat)openTile(current)}
    else if(back){
      e.preventDefault();
      if($('toast').classList.contains('show')){$('toast').classList.remove('show');return;}
      var home=rows[2][0];
      if(current!==home){focusTile(home);return;}
      showDialog('Exit Command Deck?','Choose Exit to close the dashboard and return to the TV.','exit');
    }
    else if(k==='Tab'){
      e.preventDefault();
      var all=[].concat.apply([],rows),idx=all.indexOf(current);
      focusTile(all[(idx+(e.shiftKey?-1:1)+all.length)%all.length]);
    }
  });

  /* ---------- Clock, ticker, layout, particles (from approved mockup) ---------- */
  function updateClock(){
    var now=new Date(),tz='America/Los_Angeles';
    var parts=new Intl.DateTimeFormat('en-US',{timeZone:tz,hour:'numeric',minute:'2-digit',second:'2-digit',hour12:true}).formatToParts(now);
    var p={};parts.forEach(function(x){p[x.type]=x.value});
    $('clock').textContent='';
    $('clock').appendChild(document.createTextNode(p.hour+':'+p.minute));
    var sec=el('span','sec');sec.textContent=':'+p.second;$('clock').appendChild(sec);
    var ap=el('small');ap.textContent=p.dayPeriod;$('clock').appendChild(ap);
    var day=new Intl.DateTimeFormat('en-US',{timeZone:tz,weekday:'long'}).format(now);
    var date=new Intl.DateTimeFormat('en-US',{timeZone:tz,month:'short',day:'numeric',year:'numeric'}).format(now);
    $('date').textContent='';$('date').appendChild(document.createTextNode(day));$('date').appendChild(el('br'));$('date').appendChild(document.createTextNode(date));
  }
  updateClock();setInterval(updateClock,1000);

  /* ---------- Live data (v1.0.4) ----------
   * The page asks the helper service (127.0.0.1:18103) for /live. The service
   * fetches public, keyless sources: Open-Meteo weather for Fontana, CA, the
   * Terrence AI Hub YouTube RSS feed, and CISA advisories. Cards that need a
   * private login (X posts, calendar and tasks, business numbers) say
   * "Not connected" instead of showing sample data. */
  var liveState={loaded:false,resp:null,err:''};
  var LIVE_REFRESH_MS=15*60*1000;
  var WMO={0:'Clear sky',1:'Mainly clear',2:'Partly cloudy',3:'Overcast',45:'Fog',48:'Freezing fog',51:'Light drizzle',53:'Drizzle',55:'Heavy drizzle',56:'Freezing drizzle',57:'Freezing drizzle',61:'Light rain',63:'Rain',65:'Heavy rain',66:'Freezing rain',67:'Freezing rain',71:'Light snow',73:'Snow',75:'Heavy snow',77:'Snow grains',80:'Light showers',81:'Showers',82:'Heavy showers',85:'Snow showers',86:'Snow showers',95:'Thunderstorm',96:'Thunderstorm with hail',99:'Thunderstorm with hail'};
  function wmo(c){return WMO[c]||'Conditions unavailable'}
  function ptTime(ms){
    if(!ms)return '';
    try{var p={},parts=new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',hour:'numeric',minute:'2-digit',hour12:true}).formatToParts(new Date(ms));parts.forEach(function(x){p[x.type]=x.value});return p.hour+':'+p.minute+' '+p.dayPeriod}
    catch(e){var d=new Date(ms);return d.getHours()+':'+(d.getMinutes()<10?'0':'')+d.getMinutes()}
  }
  function ptDay(iso){
    if(!iso)return '';
    var t=Date.parse(iso);if(isNaN(t))return '';
    return new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',month:'short',day:'numeric',year:'numeric'}).format(new Date(t));
  }
  function clear(n){while(n.firstChild)n.removeChild(n.firstChild)}
  function add(parent,tag,cls,text){var e=el(tag,cls);if(text!==undefined)e.textContent=text;parent.appendChild(e);return e}

  function renderWeather(){
    var box=$('weather'),val=$('wval'),sub=$('wsub');
    var w=liveState.resp&&liveState.resp.weather;
    clear(sub);
    if(w&&w.ok&&w.data){
      var d=w.data;
      box.classList.remove('offline');
      var line=d.tempF+'°F · '+wmo(d.code);
      val.textContent=line;
      var hl=[];
      if(d.highF!==null&&d.highF!==undefined)hl.push('H '+d.highF+'°');
      if(d.lowF!==null&&d.lowF!==undefined)hl.push('L '+d.lowF+'°');
      sub.textContent=(hl.length?hl.join('  ')+' · ':'')+(w.stale?'Offline · last update ':'Updated ')+ptTime(w.fetchedAt);
      box.setAttribute('aria-label','Fontana, CA weather: '+line+(hl.length?', '+hl.join(', '):''));
      return;
    }
    box.classList.add('offline');
    if(!liveState.loaded){val.textContent='Weather loading…';box.classList.remove('offline');return;}
    val.textContent='Weather unavailable';
    sub.textContent=inTizenBrew()?'Offline · retrying':'Live weather needs the TizenBrew helper';
    box.setAttribute('aria-label','Fontana, CA weather unavailable');
  }

  function setBadge(b,state){
    var badge=b.querySelector('.badge');
    badge.className=state==='live'?'badge badge-live':(state==='off'?'badge badge-off':'badge');
    badge.textContent=state==='live'?'LIVE':(state==='off'?'NOT CONNECTED':'');
  }
  function feedState(f){
    if(!liveState.loaded)return 'loading';
    if(f&&f.ok&&f.data)return 'ok';
    return 'unavailable';
  }
  function feedNote(f,source){
    if(!f||!f.fetchedAt)return source;
    return source+' · '+(f.stale?'offline, last update ':'updated ')+ptTime(f.fetchedAt);
  }

  function renderCards(){
    var r=liveState.resp||{};
    business.forEach(function(d){
      var b=d.btn,body=b.querySelector('.biz-body'),open=b.querySelector('.biz-open');
      clear(body);
      if(d.key==='hub'){
        var f=r.youtube,st=feedState(f);
        if(st==='ok'&&f.data.items.length){
          var v=f.data.items[0];
          setBadge(b,'live');
          add(body,'div','meta',v.isShort?'Latest upload · Short':'Latest upload');
          add(body,'div','card-title',v.title);
          add(body,'div','card-note',(v.published?'Published '+ptDay(v.published)+' · ':'')+feedNote(f,'YouTube'));
          d.preview='Latest upload';
        }else if(st==='ok'){
          setBadge(b,'live');
          add(body,'div','card-title','No public uploads yet');
          add(body,'div','card-note',feedNote(f,'YouTube'));
          d.preview='YouTube channel';
        }else{
          setBadge(b,'');
          add(body,'div','card-title',st==='loading'?'Loading latest upload…':'YouTube feed unavailable');
          add(body,'div','card-note',st==='loading'?'':(inTizenBrew()?'Offline · retrying automatically':'Live data needs the TizenBrew helper'));
          d.preview='YouTube channel';
        }
      }else if(d.key==='x'){
        setBadge(b,'off');
        add(body,'div','meta','Latest post');
        add(body,'div','card-title','Not connected');
        add(body,'div','card-note','X requires a signed-in API for posts. No public feed without a key is available.');
        d.preview='Not connected';
      }else if(d.key==='today'){
        var now=new Date(),tz='America/Los_Angeles';
        setBadge(b,'live');
        add(body,'div','meta',new Intl.DateTimeFormat('en-US',{timeZone:tz,weekday:'long'}).format(now));
        add(body,'div','today-big',new Intl.DateTimeFormat('en-US',{timeZone:tz,month:'long',day:'numeric',year:'numeric'}).format(now));
        add(body,'div','card-note','Calendar and tasks: Not connected');
        d.preview='Date · calendar not connected';
      }else if(d.key==='pulse'&&window.BusinessNumbers&&BusinessNumbers.configured()){
        var bn=BusinessNumbers.state(),badge=b.querySelector('.badge');
        if(bn==='ok'){
          var pulseItems=[['Leads','Qualified leads (this month)'],['Open quotes','Open quotes'],['Builds','Active builds'],['Revenue','Monthly revenue']];
          var entered=0;
          var pg=add(body,'div','bn-pulse');
          pulseItems.forEach(function(p){
            var v=BusinessNumbers.view(p[1]),row=add(pg,'div','bn-pulse-item');
            if(v.state==='value')entered++;
            row.setAttribute('data-metric',p[1]);
            var line=add(row,'div','bn-pulse-line');
            add(line,'span','bn-pulse-label',p[0]);
            var val=add(line,'b',v.state==='value'?'':'bn-pulse-empty',v.text);
            if(v.state==='value'&&v.text.length>11)val.classList.add('bn-long');
            add(row,'div','bn-pulse-date',v.date||'');
          });
          badge.className=entered?'badge badge-live':'badge badge-off';
          badge.textContent=entered?'SHEET':(pulseItems.some(function(p){return BusinessNumbers.view(p[1]).state==='empty';})?'NOT ENTERED':'CHECK SHEET');
          d.preview='Business numbers';
          body.classList.add('bn-pulse-body');
        }else{
          badge.className='badge badge-off';
          badge.textContent=BusinessNumbers.statusText();
          var emptyStats=add(body,'div','stats');
          ['Leads','Open quotes','Builds'].forEach(function(lbl){var st=add(emptyStats,'div','stat');add(st,'b','','--');add(st,'span','',lbl)});
          add(body,'div','pulse-note',BusinessNumbers.statusText());
          d.preview=BusinessNumbers.statusText();
          body.classList.remove('bn-pulse-body');
        }
      }else if(d.key==='pulse'){
        body.classList.remove('bn-pulse-body');
        setBadge(b,'off');
        var stats=add(body,'div','stats');
        ['Leads','Quotes due','Builds'].forEach(function(lbl){var s=add(stats,'div','stat');add(s,'b','','--');add(s,'span','',lbl)});
        add(body,'div','pulse-note','Not connected · business numbers are private and no live source is linked');
        d.preview='Not connected';
      }
      open.textContent='OK · '+d.preview;
    });
    if(current&&current._data&&current._data.kind==='card')$('heroText').textContent=current._data.name+' · '+current._data.preview;
  }

  function cardDialogText(d){
    var r=liveState.resp||{};
    if(d.key==='hub'){
      var f=r.youtube;
      if(f&&f.ok&&f.data&&f.data.items.length){
        return f.data.items.slice(0,3).map(function(v){return v.title+(v.published?' ('+ptDay(v.published)+')':'')}).join('  ·  ');
      }
      return feedState(f)==='loading'?'Loading the latest uploads…':'The YouTube feed is unavailable right now.';
    }
    if(d.key==='x')return 'Not connected. Showing the latest @CryptoMentionss post needs an X API login, and no key is stored on this TV.';
    if(d.key==='today')return 'Shows today\'s date. Calendar events and tasks are not connected.';
    if(d.key==='pulse'){
      if(window.BusinessNumbers&&BusinessNumbers.configured()){
        return BusinessNumbers.state()==='ok'?BusinessNumbers.description():BusinessNumbers.statusText()+'\n\n'+BusinessNumbers.note();
      }
      return 'Not connected. Leads, quotes and builds are private business numbers, and no live source is linked.';
    }
    return '';
  }

  function renderTicker(){
    var r=liveState.resp||{},items=[];
    var w=r.weather;
    if(w&&w.ok&&w.data)items.push('Fontana '+w.data.tempF+'°F, '+wmo(w.data.code)+(w.stale?' (last update '+ptTime(w.fetchedAt)+')':''));
    var y=r.youtube;
    if(y&&y.ok&&y.data)y.data.items.slice(0,3).forEach(function(v){items.push('Terrence AI Hub: '+v.title)});
    var c=r.cisa;
    if(c&&c.ok&&c.data)c.data.items.slice(0,5).forEach(function(a){items.push('CISA: '+a.title+(a.published?' ('+ptDay(a.published)+')':''));})
    if(!items.length)items.push(liveState.loaded?(inTizenBrew()?'Live updates unavailable · offline':'Live updates need the TizenBrew helper'):'Loading live updates…');
    var t=$('ticker');clear(t);
    function group(){var g=el('div','ticker-group');items.forEach(function(x){add(g,'span','ticker-item',x)});return g}
    t.appendChild(group());var g2=group();g2.setAttribute('aria-hidden','true');t.appendChild(g2);
  }

  function renderLive(){renderWeather();renderCards();renderTicker();}
  function loadLive(){
    if(!inTizenBrew()){liveState.loaded=true;liveState.resp=null;renderLive();return;}
    svcRequest('/live',function(err,status,j){
      liveState.loaded=true;
      if(!err&&status===200&&j&&j.ok){liveState.resp=j;liveState.err='';}
      else{liveState.resp=null;liveState.err=err||String(status);}
      renderLive();
    });
  }
  renderLive();
  loadLive();
  setInterval(loadLive,LIVE_REFRESH_MS);
  setInterval(function(){renderCards()},60*1000);

  function fit(){
    var s=Math.min(window.innerWidth/1920,window.innerHeight/1080);
    var x=(window.innerWidth-1920*s)/2,y=(window.innerHeight-1080*s)/2;
    $('stage').style.transform='translate('+x+'px,'+y+'px) scale('+s+')';
  }
  window.addEventListener('resize',fit);fit();

  var canvas=$('particles'),ctx=canvas.getContext('2d'),seed=24;
  function rand(){seed=(seed*16807)%2147483647;return(seed-1)/2147483646}
  var particles=[];
  for(var i=0;i<85;i++)particles.push({x:rand()*1920,y:rand()*1080,r:.7+rand()*1.8,vx:(rand()-.5)*.22,vy:-.08-rand()*.25,a:.15+rand()*.5,p:rand()*6.28});
  function draw(){
    ctx.clearRect(0,0,1920,1080);
    particles.forEach(function(p){ctx.beginPath();ctx.arc(p.x,p.y,p.r,0,Math.PI*2);ctx.fillStyle='rgba(80,245,195,'+(p.a*(.75+.25*Math.sin(p.p)))+')';ctx.fill()});
  }
  var reduced=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var last=0;
  function animate(t){
    if(t-last>32){
      last=t;
      particles.forEach(function(p){p.x+=p.vx;p.y+=p.vy;p.p+=.025;if(p.y< -5)p.y=1085;if(p.x< -5)p.x=1925;if(p.x>1925)p.x=-5});
      draw();
    }
    requestAnimationFrame(animate);
  }
  draw();if(!reduced)requestAnimationFrame(animate);

  if(window.PageSwitch)PageSwitch.init({focusTile:focusTile,currentFocus:function(){return current},contractsButton:cbEntry,bizopsButton:boEntry});
  if(window.ContractBoard)ContractBoard.init({svcRequest:svcRequest,inTizenBrew:inTizenBrew,onClose:function(){if(window.PageSwitch)PageSwitch.focusReturn();else if(current)current.focus({preventScroll:true});}});
  if(window.BusinessOps)BusinessOps.init({svcRequest:svcRequest,inTizenBrew:inTizenBrew,buildSwitch:function(bar,page){if(window.PageSwitch)PageSwitch.buildSwitch(bar,page)},refreshSwitch:function(){if(window.PageSwitch)PageSwitch.refreshSwitch()},focusSwitch:function(p){if(window.PageSwitch)PageSwitch.focusSwitch(p)},switchKey:function(p,e,d,o){return window.PageSwitch?PageSwitch.switchKey(p,e,d,o):false},onClose:function(){if(window.PageSwitch)PageSwitch.focusReturn();else if(current)current.focus({preventScroll:true});}});

  if(window.BusinessNumbers){
    BusinessNumbers.subscribe(function(){renderCards();});
    BusinessNumbers.init({svcRequest:svcRequest,inTizenBrew:inTizenBrew});
  }

  // Start on Disney+, matching the approved mockup.
  focusTile(rows[2][4]);

  // Expose a small read-only state hook for automated tests.
  window.__deck={board:function(){return window.ContractBoard?ContractBoard.state():null},bizops:function(){return window.BusinessOps?BusinessOps.state():null},pages:function(){return window.PageSwitch?PageSwitch.state():null},getFocus:function(){return current?current._data.name:null},rows:function(){return rows.map(function(r){return r.map(function(b){return b._data.name})})},tracks:function(){return tracks.map(function(t){return t.title})}};
})();
