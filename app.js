  var UI_BUILD='0101-1552'; // build.js が自動で刻印する（コード.gs 側と照合して貼り替え漏れを検知）
  var role = 'staff', planData = null, curWeek = 0, stores = [], region = '';
  // ★第44版: だれか・店・役割は窓口（doPost）が札から決め、ここで送る email・署名は窓口が上書きする（空のままでよい）
  var userEmail = '';
  var userSignature = '';
  var READ_ONLY = false; // 本部のアカウント＝見るだけ（保存・出力・学習を送らない。窓口も断る）
  // ★第44版: 端末の覚え（地域・店・週など）。公開元（acoop-ai.github.io）は、ほかのアプリと端末の置き場を共有する＝名前に印を付けて混ぜない。置き場を使えない端末でも動く
  var LS = { get: function(k){ try { return window.localStorage.getItem('shijisuru:'+k); } catch(e){ return null; } },
             set: function(k,v){ try { window.localStorage.setItem('shijisuru:'+k, v); } catch(e){} } };
  var DEFAULT_PROMO = ["広告","52週MD","定番上位単品","よりどり","月間厳選","指定インプロ","自店インプロ","４時の市"];
  var CATEGORIES = DEFAULT_PROMO.slice();
  var promoOrder = DEFAULT_PROMO.slice();
  var undoStack = [];
  var suggestTarget = null; // {ri, inputEl}
  var composing = false;
  var commentSpanMap = {}; // コメント縦結合 {ri:{render,span}}

  // コメント縦結合の判定（手動mergeUp＋よりどり自動。出力シート側と同一ロジック）
  function computeCommentSpans(rows){
    var map={}, i=0;
    while(i<rows.length){
      var j=i+1;
      while(j<rows.length){
        var manual = rows[j].mergeUp===true;
        var auto = !!(rows[i].comment && rows[i].category==='よりどり' && rows[j].category==='よりどり'
                      && rows[j].comment===rows[i].comment && rows[j].mergeUp!==false);
        if(manual||auto) j++; else break;
      }
      map[i]={render:true,span:j-i};
      for(var k=i+1;k<j;k++) map[k]={render:false,span:0};
      i=j;
    }
    return map;
  }
  // 1段目ヘッダの実測高を2段目のtopに反映（先頭行の▲がヘッダに隠れる対策）
  function syncHeaderOffset(){
    var hr1=document.getElementById('hr1');
    if(!hr1) return;
    var h=Math.round(hr1.getBoundingClientRect().height);
    if(h>0) document.getElementById('tbl').style.setProperty('--hdr1', h+'px');
  }

  // 店の一覧と権限を読む（読むだけ・30 秒で「もう一度」）。権限の判定はサーバーが持つ（前と同じ）
  function loadStores(){
    showOverlay('店舗マスタと権限を確認中...');
    readServer('getStores',[userEmail,userSignature],{ title:'店の一覧を読めませんでした', prefix:'マスタ読込失敗: ', retry:loadStores,
      ok:function(list){
        stores = list;
        var a = document.getElementById('selAdminStore'); a.innerHTML='';
        list.forEach(function(s){ var o=document.createElement('option'); o.value=s.name; o.text=s.name+' ('+s.region+')'; a.appendChild(o); });
        restorePrefs();
        // ★第44版: 店のアカウントは自分の店だけ＝地域と店を選んだ状態にして、変えられないようにする
        if(list.length===1){
          var only=list[0], rs=document.getElementById('selRegion'), ss1=document.getElementById('selStore');
          rs.value=only.region; onRegion(); ss1.value=only.name; checkStart(); rs.disabled=true; ss1.disabled=true;
        }
        renderPromoSort();
        // ドライブのファイル一覧（管理者の取込用）は、管理者のタブを開いたときに読む（店の利用者のたびに読まない＝第40版）
        // ★第44版: 役割はログインのときに窓口が決めた物（SJ.principal）。ここで聞き直さない（開くまでの往復を1本減らす）
        hideOverlay();
      } });
  }
  // ★第44版: 画面は GitHub Pages。ログイン（bridge.js の SJ.gate）が済んでから始める
  window.onload = function(){ if(window.SJ && SJ.gate) SJ.gate(appStart); else appStart(); };
  function appStart(){
    var who=(window.SJ && SJ.principal) || null;
    if(who){
      userEmail = who.email || ''; role = who.role==='PO' ? 'admin' : 'staff';
      READ_ONLY = who.role==='HQ'; document.body.setAttribute('data-role', who.role);
      if(who.role!=='PO'){ // 全店共通の学習（アウトパック・コメント・単位）は管理者だけ＝選ぶ所から外す
        var ta=document.getElementById('triageAction');
        if(ta) ['outpack','comment','unit'].forEach(function(v){ var o=ta.querySelector('option[value="'+v+'"]'); if(o) o.remove(); });
      }
    }
    loadStores();
    guideInit(); // 第45版: 右上の「？ 利用ガイド」（ログインが済んでから出す）
    // 画面と窓口の版（窓口を貼り直し忘れたときに分かるように。止めない・赤くするのは管理者の画面だけ）
    document.getElementById('buildTag').textContent='画面 '+UI_BUILD+' / 窓口 確認中…';
    google.script.run
      .withSuccessHandler(function(sv){
        var tag=document.getElementById('buildTag');
        if(sv===UI_BUILD){ tag.textContent='版 '+UI_BUILD; }
        else{
          tag.textContent='版 画面 '+UI_BUILD+' / 窓口 '+sv;
          if(who && who.role==='PO'){ tag.style.color='#b91c1c'; tag.style.fontWeight='700'; }
        }
      })
      .withFailureHandler(function(){
        var tag=document.getElementById('buildTag');
        tag.textContent='版 画面 '+UI_BUILD+' / 窓口 ?';
      })
      .getServerBuild();

    // Ctrl+Z（テキスト編集中はブラウザ標準に委譲）
    document.addEventListener('keydown', function(e){
      if((e.ctrlKey||e.metaKey) && e.key.toLowerCase()==='z'){
        var ae=document.activeElement;
        if(ae && (ae.tagName==='TEXTAREA' || (ae.tagName==='INPUT'&&ae.type==='text'))) return;
        if(planData){ e.preventDefault(); undoLast(); }
      }
    });
    // スクロールで候補パネルを隠す（ただしパネル内のスクロール・パネル上にマウスがある間は消さない）
    document.addEventListener('scroll', function(ev){
      var p=document.getElementById('suggest');
      if(p && p.style.display!=='none' && (suggestHover || (ev.target && ev.target.nodeType===1 && p.contains(ev.target)))) return;
      hideSuggest();
    }, true);
    window.addEventListener('resize', syncHeaderOffset);
    setupCellSelection();
  };

  function restorePrefs(){
    var r=LS.get('pref_region'); if(r){ document.getElementById('selRegion').value=r; onRegion(); }
    var sc=LS.get('pref_scale'); if(sc) document.getElementById('selScale').value=sc;
    var po=LS.get('pref_promo'); if(po){ try{ promoOrder=JSON.parse(po); }catch(e){} }
    DEFAULT_PROMO.forEach(function(c){ if(promoOrder.indexOf(c)===-1) promoOrder.push(c); });
    document.getElementById('selScale').onchange=function(){ LS.set('pref_scale',this.value); };
    document.getElementById('selAdminStore').onchange=function(){ LS.set('pref_admin_store',this.value); };
    var as=LS.get('pref_admin_store'); if(as) document.getElementById('selAdminStore').value=as;
  }

  function renderPromoSort(){
    var box=document.getElementById('promoSort'); box.innerHTML='';
    promoOrder.forEach(function(cat,idx){
      var b=document.createElement('div'); b.className='promo-badge'; b.draggable=true; b.textContent=cat;
      b.ondragstart=function(e){ e.dataTransfer.setData('text/plain',idx); b.style.opacity='.5'; };
      b.ondragend=function(){ b.style.opacity='1'; };
      b.ondragover=function(e){ e.preventDefault(); };
      b.ondrop=function(e){ e.preventDefault(); var f=parseInt(e.dataTransfer.getData('text/plain'),10); if(f!==idx){ var t=promoOrder[f]; promoOrder.splice(f,1); promoOrder.splice(idx,0,t); LS.set('pref_promo',JSON.stringify(promoOrder)); renderPromoSort(); } };
      box.appendChild(b);
    });
  }

  function switchTab(m){
    document.getElementById('tabUserBtn').classList.toggle('active',m==='user');
    document.getElementById('tabAdminBtn').classList.toggle('active',m==='admin');
    document.getElementById('panelUser').style.display = m==='user'?'block':'none';
    document.getElementById('panelAdmin').style.display = m==='admin'?'block':'none';
    if(m==='admin' && !driveFilesLoaded){ driveFilesLoaded=true; loadDriveFiles(); }
  }
  var driveFilesLoaded=false;
  // ===== 待ちの幕とハチ（第42版・共通の部品 mitsubachi の写し）=====
  // サーバーを待つ間は幕で操作を止める。0.3 秒を超えたら真ん中にハチのカード・8 秒で「時間がかかっています」。
  // 読むだけの操作は 30 秒で待つのをやめ、同じ所に困り顔と「もう一度」（readServer・callServer の giveUp）。保存・出力・取込は打ち切らない。
  var BEE_HINT_MS=300, BEE_SLOW_MS=8000, BEE_SLOW_TEXT='時間がかかっています（通信を確かめています）…';
  var ov={h:null, plain:null, tm:[]};
  function ovClear(){
    if(ov.h){ ov.h.end(); ov.h=null; }
    ov.plain=null; ov.tm.forEach(clearTimeout); ov.tm=[];
    document.getElementById('overlayCard').textContent='';
  }
  function showOverlay(t){
    var n=document.getElementById('overlay'), card=document.getElementById('overlayCard');
    if(n.classList.contains('is-error')){ ovClear(); n.classList.remove('is-error','is-shown'); }
    n.classList.add('show');
    if(ov.h){ ov.h.stage(t); return; }                 // 幕が出たまま字だけ替える（8 秒を数え直す）
    if(ov.plain){ ov.plain.textContent=t; return; }
    if(window.Mitsubachi){
      ov.h=Mitsubachi.wait(card,{ text:t, delay:BEE_HINT_MS, slowMs:BEE_SLOW_MS, slowText:BEE_SLOW_TEXT, onShown:function(){ n.classList.add('is-shown'); } });
      return;
    }
    var box=document.createElement('div'); box.className='ov-plain'; box.setAttribute('role','status'); // 部品が動かない端末: 回る印と字
    var sp=document.createElement('div'); sp.className='spin'; box.appendChild(sp);
    ov.plain=document.createElement('span'); ov.plain.textContent=t; box.appendChild(ov.plain);
    card.appendChild(box);
    ov.tm.push(setTimeout(function(){ n.classList.add('is-shown'); }, BEE_HINT_MS));
    ov.tm.push(setTimeout(function(){ if(ov.plain) ov.plain.textContent=BEE_SLOW_TEXT; }, BEE_SLOW_MS));
  }
  function overlayStage(t){ if(ov.h) ov.h.stage(t); else if(ov.plain) ov.plain.textContent=t; }
  function hideOverlay(){ ovClear(); document.getElementById('overlay').classList.remove('show','is-shown','is-error'); }
  // やり直せば直る失敗（30 秒・混雑・通信）を、待ちの幕の同じ所に出す。o: {title, text, retry, close}
  function showRetry(o){
    var n=document.getElementById('overlay'), card=document.getElementById('overlayCard');
    ovClear(); n.classList.add('show','is-shown','is-error');
    function run(fn){ return function(){ hideOverlay(); if(fn) fn(); }; }
    if(window.Mitsubachi){
      Mitsubachi.error(card,{ title:o.title, text:o.text, retryLabel:'もう一度', onRetry:run(o.retry), closeLabel:'閉じる', onClose:run(o.close), size:'s64' });
    } else {
      var box=document.createElement('div'); box.setAttribute('role','alert');
      var b=document.createElement('b'); b.textContent=o.title; box.appendChild(b);
      var p=document.createElement('p'); p.textContent=o.text; box.appendChild(p);
      [['もう一度',o.retry],['閉じる',o.close]].forEach(function(x){ var bt=document.createElement('button'); bt.type='button'; bt.className='btn btn-sm'; bt.textContent=x[0]; bt.onclick=run(x[1]); box.appendChild(bt); });
      card.appendChild(box);
    }
    var f=card.querySelector('button'); if(f) f.focus();
  }
  document.addEventListener('keydown', function(e){ // Esc＝「閉じる」（困り顔のカードが出ているときだけ）
    if(e.key!=='Escape') return;
    var n=document.getElementById('overlay'); if(!n.classList.contains('is-error')) return;
    var bs=document.getElementById('overlayCard').querySelectorAll('button'); if(bs.length>1&&!bs[bs.length-1].disabled) bs[bs.length-1].click();
  });

  function onRegion(){
    region=document.getElementById('selRegion').value; LS.set('pref_region',region);
    var ss=document.getElementById('selStore'); ss.innerHTML='<option value="" disabled selected>選択してください</option>';
    stores.filter(function(s){return s.region===region;}).forEach(function(s){ var o=document.createElement('option'); o.value=s.name; o.text=s.name; ss.appendChild(o); });
    ss.disabled=false;
    var last=LS.get('pref_store'); if(last && stores.some(function(s){return s.region===region&&s.name===last;})) ss.value=last;
    checkStart();
  }
  function checkStart(){
    var s=document.getElementById('selStore').value; if(s) LS.set('pref_store',s);
    document.getElementById('btnStart').disabled = !(region && s);
  }

  function loadDriveFiles(){
    google.script.run.withSuccessHandler(function(files){
      var s=document.getElementById('selSummaryFile'), c=document.getElementById('selCatalogFile');
      // ★第49版: 名前で見分けた物（サマリー／番号表）を先頭の組に。ほかのファイルが増えても探さずに選べる
      [[s,'summary','サマリー'],[c,'catalog','呼出番号表']].forEach(function(x){
        x[0].innerHTML='<option value="">-- 選択 --</option>';
        [[x[2],true],['ほかのスプレッドシート（新しい順）',false]].forEach(function(grp){
          var list=files.filter(function(f){ return (f.kind===x[1])===grp[1]; });
          if(!list.length) return;
          var g=document.createElement('optgroup'); g.label=grp[0];
          list.forEach(function(f){ var o=document.createElement('option'); o.value=f.id; o.text=f.name+' ('+f.updated+')'; g.appendChild(o); });
          x[0].appendChild(g);
        });
      });
      var ls=LS.get('pref_sfile'), lc=LS.get('pref_cfile');
      if(ls) s.value=ls; if(lc) c.value=lc;
    }).getDriveFiles();
  }
  function importAll(){
    var sid=document.getElementById('selSummaryFile').value, cid=document.getElementById('selCatalogFile').value;
    if(!sid && !cid){ alert('サマリーまたはカタログを選択してください。'); return; }
    var lastRow=parseInt(document.getElementById('inpLastRow').value,10);
    var opts = lastRow>0 ? {lastDataRow:lastRow} : {};
    showOverlay('ファイルを解析・取込中...');
    google.script.run.withSuccessHandler(function(res){
      hideOverlay();
      if(sid) LS.set('pref_sfile',sid); if(cid) LS.set('pref_cfile',cid);
      var msg='取込完了！\n';
      if(res.summary){
        msg+='・サマリー: '+res.summary.weeks_count+'週（推定年 '+res.summary.year+'）\n';
        if(res.summary.print_area) msg+='・✅ 印刷範囲を検出: '+res.summary.print_area+'（範囲外の残骸は読みません）\n';
        else if(res.summary.manual_row) msg+='・有効データ最終行: '+res.summary.manual_row+'行（管理者指定）\n';
        else msg+='・⚠ 印刷範囲が検出できませんでした。前月の残骸商品が混ざる場合は「有効データ最終行」を指定して再取込してください。\n';
      }
      if(res.catalog) msg+='・カタログ: 首都圏 '+res.catalog.metro_count+'件 / 北関東 '+res.catalog.nk_count+'件\n';
      msg+='\n詳細は診断ログで確認できます。';
      alert(msg);
    }).withFailureHandler(function(e){ hideOverlay(); alert('取込エラー:\n'+e.message); }).importAllFilesFromDrive(sid,cid,opts,userEmail,userSignature);
  }
  function showLog(){
    var pre=document.getElementById('logPre');
    if(pre.style.display==='block'){ pre.style.display='none'; return; }
    pre.textContent='取得中...'; pre.style.display='block';
    google.script.run.withSuccessHandler(function(a){ pre.textContent=a.join('\n'); }).withFailureHandler(function(e){ pre.textContent='エラー: '+e.message; }).getDebugLog(userEmail,userSignature);
  }
  function runCatalogInspect(){
    var q=document.getElementById('inpCatQuery').value;
    var pre=document.getElementById('catInspectPre');
    pre.textContent='検査中...'; pre.style.display='block';
    google.script.run.withSuccessHandler(function(r){
      var lines=[];
      lines.push('■ 保存済みカタログ（アプリが候補・呼出補完に使うデータ）');
      lines.push('  北関東: '+r.nk_count+'件（うち呼出番号なし '+r.nk_nocall+'件）');
      lines.push('  首都圏: '+r.metro_count+'件（うち呼出番号なし '+r.metro_nocall+'件）');
      if(r.nk_count===0 && r.metro_count===0){
        lines.push('');
        lines.push('⚠ カタログが1件も保存されていません。上の「②商品カタログ」を選んで取り込んでください。');
      }
      if(r.query){
        lines.push('');
        lines.push('■ 「'+r.query+'」の検索結果: '+r.hit_total+'件'+(r.hit_total>30?'（先頭30件を表示）':''));
        r.hits.forEach(function(h){ lines.push('  ['+h.region+'] '+h.name+' → 呼出 '+(h.call_no||'（なし）')+(h.price?('　'+h.price):'')); });
        if(!r.hit_total){
          lines.push('  → 保存済みカタログにこの商品はありません。番号表（原本）にあるのに出ない場合、');
          lines.push('    取込が古い版のままです。最新のカタログファイルを選んで再取込してください。');
        }
      }
      pre.textContent=lines.join('\n');
    }).withFailureHandler(function(e){ pre.textContent='検査失敗: '+e.message; }).inspectCatalog(q,userEmail,userSignature);
  }
  function runPlanInspect(){
    var pre=document.getElementById('planInspectPre');
    pre.textContent='診断中...'; pre.style.display='block';
    google.script.run.withSuccessHandler(function(r){
      var L=[];
      L.push('■ 隠しシートの総行数: '+r.rows_total);
      if(r.summary){
        if(r.summary.error){ L.push('■ 取込サマリー: 読込エラー: '+r.summary.error); }
        else{
          L.push('■ 現在の取込サマリー（月 '+r.summary.label+'）の各週の日付:');
          r.summary.weeks.forEach(function(w){ L.push('   第'+w.num+'週: '+w.dates); });
        }
      } else { L.push('■ 取込サマリー: なし'); }
      L.push('');
      if(!r.plans.length){ L.push('■ 保存された計画データ（saved_plan_）は 0 件です。'); }
      else{
        L.push('■ 保存された計画データ: '+r.plans.length+' 件');
        r.plans.forEach(function(p){
          L.push('');
          L.push('── ['+(p.load_ok?'✅読込OK':'❌読込失敗')+'] '+p.key);
          if(p.chunked){
            var miss=p.missing_parts.length? ('  ⚠欠落パート='+p.missing_parts.join(',')) : '  (欠落なし)';
            L.push('   分割保存: 宣言'+p.declared_chunks+'個 / 実在'+p.parts_present+'個'+miss);
            if(p.declared_len>=0) L.push('   期待長='+p.declared_len+' / 実際の再組立長='+p.reassembled_len+(p.declared_len!==p.reassembled_len?'  ⚠不一致':'  ✓一致'));
            else L.push('   （旧形式のため期待長の記録なし。実際の再組立長='+p.reassembled_len+'）');
          } else {
            L.push('   単一保存（分割なし）: 長さ='+p.main_len);
          }
          if(p.error){ L.push('   ❌ 読込エラー: '+p.error); }
          if(p.load_ok){
            var dt=p.savedAt? new Date(p.savedAt).toLocaleString('ja-JP') : '不明';
            L.push('   月ラベル='+(p.label||'?')+' / 保存時刻='+dt+' / 週数='+p.weeks.length);
            p.weeks.forEach(function(w){ L.push('      第'+w.num+'週: 行数'+w.rows+' / 日付 '+w.dates); });
          }
        });
        L.push('');
        L.push('【読み方】❌読込失敗があれば＝分割保存の壊れ（欠落パート/長さ不一致）が原因。');
        L.push('　　　　　全部✅なのに画面が初期化されるなら＝上のサマリーの日付と、各週の日付の食い違いが原因。');
      }
      pre.textContent=L.join('\n');
    }).withFailureHandler(function(e){ pre.textContent='診断失敗: '+e.message; }).inspectPlanSnapshots(userEmail,userSignature);
  }
  function runSalvagePreview(){
    var pre=document.getElementById('planInspectPre');
    pre.textContent='救出プレビュー中...'; pre.style.display='block';
    google.script.run.withSuccessHandler(function(r){
      var L=[];
      if(!r.salvaged.length){ L.push('■ 読み込めない（破損した）保存データはありません。救出は不要です。'); pre.textContent=L.join('\n'); return; }
      L.push('■ 破損した保存データから救出できる週（読み取りプレビュー・まだ書き戻していません）:');
      r.salvaged.forEach(function(s){
        L.push('');
        L.push('── '+s.key);
        L.push('   分割: 宣言'+s.declared_chunks+' / 読めたパート'+s.present_parts.length+'個'+(s.missing_parts.length?('  ⚠欠落='+s.missing_parts.join(',')):'')+' / 連結長'+s.text_len);
        if(!s.weeks.length){
          L.push('   → 完全な週は自動抽出できませんでした。下の「構造プローブ」を貼って教えてください（構造に合わせて直します）。');
          if(s.probe){
            L.push('   ── 構造プローブ ──');
            L.push('   マーカー数: {"num":='+s.probe.n_brace_num+' / "dates":='+s.probe.n_dates+' / "rows":[='+s.probe.n_rows+' / "weekdays":='+s.probe.n_weekdays+' / "category":='+s.probe.n_category);
            L.push('   先頭300字: '+s.probe.head);
            L.push('   "dates"周辺: '+s.probe.around_dates);
          }
        }
        else{
          L.push('   → 救出できた週: '+s.weeks.length+'個');
          s.weeks.forEach(function(w){
            L.push('      第'+w.num+'週: 行数'+w.rows+' / 日付 '+w.dates);
            if(w.sample_names && w.sample_names.length) L.push('         商品例: '+w.sample_names.join(' / '));
          });
        }
      });
      // 救出できた週があれば復旧ボタンを出す（最初の救出可能キーを対象）
      var hit=r.salvaged.find(function(s){ return s.weeks && s.weeks.length; });
      if(hit){ window._salvageKey=hit.key; document.getElementById('recoverRow').style.display='block'; }
      else { document.getElementById('recoverRow').style.display='none'; }
      L.push('');
      L.push('【確認】上の「商品例」に見覚えがあれば、それがあなたの編集内容です。下のボタンで復旧できます。');
      pre.textContent=L.join('\n');
    }).withFailureHandler(function(e){ pre.textContent='救出失敗: '+e.message; }).salvageBrokenSnapshots(userEmail,userSignature);
  }
  function doRecover(){
    if(!window._salvageKey){ alert('先に「救出プレビュー」を実行してください。'); return; }
    var wk=document.getElementById('recoverWeeks').value.trim();
    if(!confirm('第'+wk+'週を救出データで復旧します。\n現在の内容は自動でバックアップしてから書き戻すので安全です。\nよろしいですか？')) return;
    var pre=document.getElementById('planInspectPre');
    pre.textContent='復旧中...'; pre.style.display='block';
    google.script.run.withSuccessHandler(function(r){
      pre.textContent='✅ 復旧しました。\n  書き戻し先: '+r.target_key+'\n  復旧した週: 第'+r.replaced.join('・')+'週'+(r.not_found.length?('\n  ⚠見つからなかった週: '+r.not_found.join(',')):'')+'\n  バックアップ: '+r.backup_key+'（万一のときの取り消し用）\n\n【次】「店舗計画作成」のタブに戻り、店舗を選んで「計画の編集・出力を開始」で開き直すと、復旧した第'+r.replaced.join('・')+'週が表示されます。';
      alert('復旧しました。「店舗計画作成」のタブに戻って計画を開き直して、第'+r.replaced.join('・')+'週をご確認ください。');
    }).withFailureHandler(function(e){ pre.textContent='復旧失敗: '+e.message; alert('復旧失敗: '+e.message); }).recoverBrokenWeeks(window._salvageKey, wk, userEmail, userSignature);
  }
  function importLearned(){
    var st=document.getElementById('selAdminStore').value, js=document.getElementById('inpLearnedJson').value.trim();
    if(!st||!js){ alert('店舗とJSONを入力してください。'); return; }
    showOverlay('店舗設定を流し込み中...');
    google.script.run.withSuccessHandler(function(){ hideOverlay(); document.getElementById('inpLearnedJson').value=''; alert('店舗「'+st+'」へ学習を取り込みました。'); })
      .withFailureHandler(function(e){ hideOverlay(); alert('失敗: '+e.message); }).importLearnedDataDirect(st,js,'惣菜',userEmail,userSignature);
  }
  function importGlobal(){
    var js=document.getElementById('inpGlobalJson').value.trim();
    if(!js){ alert('JSONを貼り付けてください。'); return; }
    showOverlay('全店共通の学習を取り込み中...');
    google.script.run.withSuccessHandler(function(res){ hideOverlay(); document.getElementById('inpGlobalJson').value=''; alert('全店共通の学習を取り込みました（'+res.applied.join(' / ')+'）。'); })
      .withFailureHandler(function(e){ hideOverlay(); alert('失敗: '+e.message); }).importGlobalLearningDirect(js,'惣菜',userEmail,userSignature); // ★第40版: 部門の引数の抜けを直した
  }

  // ===================== エディタ =====================
  // ★開き直す前に、保存待ち・保存中の変更を必ず書き終える（書き終わる前に読むと古い保存を掴み、直した内容が戻る）。
  function startEditing(){ flushThen(startEditingNow); }
  function startEditingNow(){
    var store=document.getElementById('selStore').value, scale=parseInt(document.getElementById('selScale').value,10);
    var teiban=document.getElementById('chkTeiban').checked;
    if(!store){ alert('店舗を選択してください。'); return; }
    showOverlay('計画データを構築中...');
    callServer('parseStoreData',[store,region,scale,teiban,'惣菜',promoOrder,userEmail,userSignature],{
     retrying:function(n,sec,c){ showOverlay('計画データを構築中…（'+busyWord(c)+'。'+sec+'秒後に自動で送り直します・'+n+'回目）'); },
     giveUp:function(){ showRetry({ title:'計画を開けませんでした', text:GIVEUP_TEXT, retry:startEditingNow }); },
     fail:function(e,c){
       if(c.cat==='busy'){ showRetry({ title:'計画を開けませんでした', text:'混み合っていて開けませんでした（3回送り直しました）。少し待ってから、もう一度お試しください。', retry:startEditingNow }); return; }
       hideOverlay(); alert('エラー: '+((e&&e.message)||e)); },
     ok:function(res){
      planData=res; undoStack=[]; updateUndoBtn(); resetPersistForNewPlan(); selSet.clear(); selAnchor=null; selEnd=null; clipWeek=-1;
      // 前回編集していた週を復元（デプロイ・再起動後も同じ週から再開）
      var savedW=parseInt(LS.get('pref_week_'+store),10);
      curWeek=(savedW>=0 && savedW<res.weeks.length)?savedW:0;
      // 候補パネル用: 正規化名を前計算
      (planData.master_products||[]).forEach(function(m){ m._n = normName(m.name); });
      document.getElementById('edTitle').textContent='週間計画エディタ — '+store+'（'+region+'・'+scale+'p）';
      document.getElementById('lotInfo').textContent='ロット基準 '+scale+' ／ 候補マスタ '+((planData.master_products||[]).length)+'件';
      if(res.account) applyAccountInfo(res.account); else loadAccountInfo(); // 同じ返事に入っていれば、別に呼ばない
      updateRestoreBanner();
      document.getElementById('panelUser').style.display='none';
      document.getElementById('tabNav').style.display='none';
      document.getElementById('editor').classList.add('show');
      renderWeek(); hideOverlay();
      if(res.months) fillMonths(res.months); else loadMonths(); // 月切替プルダウン（保存済みの過去月も選べる）
    }});
  }
  // 月切替プルダウンを、この店舗で選べる月（保存済み＋現在の取込月）で埋める
  function loadMonths(){
    var sel=document.getElementById('selMonth'); if(!sel||!planData) return;
    var cur=(planData.viewing_month)|| null;
    google.script.run.withSuccessHandler(fillMonths).withFailureHandler(function(){ /* 月一覧は取れなくても編集は継続 */ })
      .getSavedMonths(planData.store_name, planData.department, userEmail, userSignature);
  }
  function fillMonths(res){
    var sel=document.getElementById('selMonth'); if(!sel||!planData) return;
    var cur=(planData.viewing_month)|| null;
    {
      var months=(res&&res.months)||[]; sel.innerHTML='';
      var selectedLabel = cur || res.current || (months[0]&&months[0].label) || '';
      months.forEach(function(m){
        var o=document.createElement('option'); o.value=m.label;
        o.text=m.label+(m.isCurrent?'（今月・取込中）':'')+(m.savedAt>0?'':(m.isCurrent?'':'（未保存）'));
        if(m.label===selectedLabel) o.selected=true;
        sel.appendChild(o);
      });
      if(!months.length){ var o=document.createElement('option'); o.text='（月データなし）'; sel.appendChild(o); }
    }
  }
  // 選んだ月を読み込む。現在月＝最新サマリー構築、過去月＝当時の保存内容をそのまま表示。
  function switchMonth(){ flushThen(switchMonthNow); } // 今の月の保存を書き終えてから切り替える
  function switchMonthNow(){
    var sel=document.getElementById('selMonth'); if(!sel||!planData) return;
    var label=sel.value;
    // いま開いている月と同じなら何もしない
    var curViewing = planData.viewing_month || null;
    var store=planData.store_name, scale=planData.scale_lot, teiban=!!planData.teiban_aggregate;
    // （今の月の保存は switchMonth の flushThen で書き終えてからここへ来る）
    showOverlay('「'+label+'」の指示書を読み込み中...');
    callServer('loadStoreMonth',[store,region,scale,teiban,'惣菜',promoOrder,label,userEmail,userSignature],{
     retrying:function(n,sec,c){ showOverlay('「'+label+'」の指示書を読み込み中…（'+busyWord(c)+'。'+sec+'秒後に自動で送り直します・'+n+'回目）'); },
     giveUp:function(){ showRetry({ title:'「'+label+'」を開けませんでした', text:GIVEUP_TEXT, retry:switchMonthNow, close:loadMonths }); },
     fail:function(e,c){
       if(c.cat==='busy'){ showRetry({ title:'「'+label+'」を開けませんでした', text:'混み合っていて開けませんでした（3回送り直しました）。少し待ってから、もう一度お試しください。', retry:switchMonthNow, close:loadMonths }); return; }
       hideOverlay(); alert('読み込みエラー: '+((e&&e.message)||e)); loadMonths(); },
     ok:function(res){
      planData=res; undoStack=[]; updateUndoBtn(); resetPersistForNewPlan();
      curWeek=0; selSet.clear(); selAnchor=null; selEnd=null; clipWeek=-1;
      (planData.master_products||[]).forEach(function(m){ m._n = normName(m.name); });
      updateRestoreBanner();
      renderWeek(); hideOverlay();
      var past = !!res.viewing_month; // 過去月フラグ
      toast(past?('📅 '+label+' の指示書を表示中（過去月＝当時の保存内容）'):('📅 今月（'+label+'）を表示中'));
    }});
  }
  function exitEditor(){ flushThen(exitEditorNow); } // 保存を書き終えてから戻る（書き終わる前に離れると直前の編集を失う）
  // 「↑ TOP」: 表のいちばん上へ（横の位置はそのまま）。上の帯（戻ると同じ所）にあり、表を送っても見えて押せる（第43版）
  function goTop(){ var w=document.getElementById('tblWrap'); if(w) w.scrollTop=0; window.scrollTo(0,0); }
  function exitEditorNow(){
    document.getElementById('editor').classList.remove('show');
    document.getElementById('panelUser').style.display='block';
    document.getElementById('tabNav').style.display='flex';
  }
  function switchWeek(d){
    var n=curWeek+d;
    if(n>=0 && n<planData.weeks.length){
      curWeek=n; selSet.clear(); selAnchor=null; selEnd=null;
      LS.set('pref_week_'+planData.store_name, n); // 前回編集していた週を記憶
      renderWeek();
    }
  }

  // アウトパック（陳列のみ）の見た目の決まりと薄さ（第46版）: 出力（店に渡る計画書）と同じ1つの部品。直すのは outpack_look.js（build.js がここへ入れる）
/*<outpack-look>*/
/* アウトパック（陳列のみ）の見た目（第46版）— 画面と出力（店に渡る計画書）で同じ決まり・同じ薄さ。
 * 直すのはこのファイルだけ。build.js が コード.gs と index.html の両方へ、このまま入れる（画面の CSS の薄さも FADE から作る）。
 * 純粋な関数だけ（Node・GAS・ブラウザで同じに動く）。 */
var OutpackLook = (function () {
  'use strict';
  // 番号表に無い（呼出が空の）品を、はじめから薄くする分類（engine.js の OUTPACK_CATEGORIES と同じ・試験でそろえる）
  var CATS = ["広告", "月間厳選", "よりどり"];
  // 色を白へ寄せる割合（その行の地の色と字の色を、同じ割合で）。
  // 0.3＝商品名の字が地に対して 4.5:1 を保てる、いちばん薄い値（印刷・白黒でも読める）。0.45 だと 3.2:1 で、印刷すると読みにくい
  var FADE = 0.3;

  // その行を薄くするか。人が ⇄ で決めた印（instore・outpack）が先。
  // 印の無い行は、番号表に無い（呼出が空の）広告・月間厳選・よりどりの品（名前の無い行・店内製造品と覚えた名前は薄くしない）
  function isDim(row, learnedInstore) {
    if (!row) return false;
    if (row.instore) return false;
    if (row.outpack) return true;
    if (!row.name || CATS.indexOf(row.category) === -1 || String(row.call_no == null ? "" : row.call_no).trim()) return false;
    return !(learnedInstore && learnedInstore.indexOf(row.name) !== -1);
  }

  // 色（#RRGGBB）を白へ FADE だけ寄せる（形の違う字はそのまま返す）。使う色は十数色なので、一度出した答えを覚える（出力は数千マス）
  var memo = {};
  function fade(hex) {
    var key = String(hex == null ? "" : hex);
    if (Object.prototype.hasOwnProperty.call(memo, key)) return memo[key];
    var m = /^#([0-9a-fA-F]{6})$/.exec(key);
    if (!m) return hex;
    var n = parseInt(m[1], 16), out = "#";
    [16, 8, 0].forEach(function (s) {
      var c = (n >> s) & 255;
      c = Math.round(c + FADE * (255 - c));
      out += (c < 16 ? "0" : "") + c.toString(16);
    });
    return (memo[key] = out.toUpperCase());
  }

  return { CATS: CATS, FADE: FADE, isDim: isDim, fade: fade };
})();
if (typeof module !== "undefined" && module.exports) module.exports = OutpackLook;
/*</outpack-look>*/
  function isDim(row){ return OutpackLook.isDim(row, planData && planData.learned_instore); }
  function normName(s){ return String(s||'').normalize('NFKC').replace(/[（(][^）)]*[）)]/g,'').replace(/\s+/g,''); }

  // ---- Undo ----
  function pushUndo(){
    // この週(ページ)は編集が始まった＝再アップロード時にデフォルトで上書きしない対象にする
    if(planData&&planData.weeks&&planData.weeks[curWeek]) planData.weeks[curWeek].edited=true;
    undoStack.push(JSON.stringify(planData.weeks)); if(undoStack.length>30) undoStack.shift(); updateUndoBtn(); schedulePersist();
  }
  function undoLast(){ if(!undoStack.length) return; planData.weeks=JSON.parse(undoStack.pop()); updateUndoBtn(); schedulePersist(); renderWeek(); }
  function updateUndoBtn(){ var b=document.getElementById('btnUndo'); if(b) b.disabled=!undoStack.length; }

  // 再描画の直前に、表内のフォーカス中の入力を確定(blur→onchange発火)して planData へ反映する。
  // 入力途中（特にIME変換中）に行複製・追加・並べ替え等でフル再描画が走ると、まだ確定していない値が
  // 消えて見える対策（2026-09-03 PO の報告「編集中に即座に戻る／行コピー時に崩れる」）。
  function commitActive(){
    try{ var a=document.activeElement; if(a && (a.tagName==='INPUT'||a.tagName==='TEXTAREA') && a.closest && a.closest('#tbody')) a.blur(); }catch(e){}
  }
  function renderWeek(){
    commitActive();
    hideSuggest();
    var wk=planData.weeks[curWeek];
    document.getElementById('weekLabel').textContent='第'+wk.num+'週  ('+wk.dates[0]+'〜'+wk.dates[wk.dates.length-1]+')';
    // まとめたコピーのボタン: 第1週は前月の保存から（前と同じ）
    var bcm=document.getElementById('btnCopyMenu'); if(bcm) bcm.textContent=(curWeek===0?'📋 前月からコピー ▾':'📋 前週からコピー ▾');
    var n1=document.getElementById('ddCopyNote1'), n2=document.getElementById('ddCopyNote2'), src=(curWeek===0?'前月の保存':'前の週');
    if(n1) n1.textContent=src+'の自店インプロを、この週へ丸ごとコピー';
    if(n2) n2.textContent=src+'の月間特売（月間厳選）を、この週へ丸ごとコピー';
    // 日の列が狭くなりすぎない幅（狭い画面では横に送る・左の列は残る）。数は1日3列×32px
    document.getElementById('tbl').style.minWidth=(902+wk.dates.length*3*32)+'px';
    var hr1=document.getElementById('hr1'), hr2=document.getElementById('hr2');
    while(hr1.cells.length>6) hr1.deleteCell(5);
    hr2.innerHTML='';
    var hols={}; (wk.holidays||[]).forEach(function(d){hols[d]=true;});
    for(var d=0; d<wk.dates.length; d++){
      var th=document.createElement('th'); th.colSpan=3;
      th.textContent=wk.dates[d]+'('+wk.weekdays[d]+(hols[wk.dates[d]]?'・祝':'')+')';
      th.className=((wk.weekdays[d]==='日'||hols[wk.dates[d]])?'cal-sun':(wk.weekdays[d]==='土'?'cal-sat':'cal-week'))+' day-sep';
      th.style.fontSize='.72rem'; th.style.padding='.2rem .1rem';
      hr1.insertBefore(th, hr1.cells[hr1.cells.length-1]);
      ['朝','追','夕'].forEach(function(t){ var s=document.createElement('th'); s.className='sub-th'+(t==='夕'?' day-sep':''); s.textContent=t; hr2.appendChild(s); });
    }
    commentSpanMap = computeCommentSpans(wk.rows);
    var tb=document.getElementById('tbody'); tb.innerHTML='';
    wk.rows.forEach(function(row,ri){ tb.appendChild(buildRow(row,ri,wk)); });
    updateWarn(wk);
    renderTriage();
    refreshSelHighlight();
    setTimeout(syncHeaderOffset, 0);
  }

  function buildRow(row,ri,wk){
    var tr=document.createElement('tr');
    tr.className='c-'+row.category + (isDim(row)?' dim':'');
    var tdO=opsTd(row,ri); tdO.classList.add('stk','stk1'); tr.appendChild(tdO);
    tr.appendChild(gridTd(catTd(row,ri),ri,GC_CAT,'stk stk2'));
    // 商品名（全行編集可＋候補パネル）
    var tdN=nameTd(row,ri); tdN.classList.add('cell-name'); tr.appendChild(gridTd(tdN,ri,GC_NAME,'stk stk3'));
    // 呼出・価格（打つのと貼るのは同じ書き方＝setCallNo / setPrice）
    tr.appendChild(gridTd(inputTd(row.call_no,function(v){ pushUndo(); setCallNo(row,v); rerenderRow(ri); }),ri,GC_CALL,'cell-call'));
    tr.appendChild(gridTd(inputTd(row.price,function(v){ pushUndo(); setPrice(row,v); }),ri,GC_PRICE));
    // 各日 朝/追/夕
    for(var d=0; d<wk.dates.length; d++){
      var dd=row.days[d];
      tr.appendChild(gridTd(lotCell(dd,'morning',row,ri,d,'m-in'),ri,gcOfLot(d,0)));
      tr.appendChild(gridTd(followCell(dd,row,ri,d),ri,gcOfLot(d,1)));
      tr.appendChild(gridTd(eveningCell(dd,row,ri,d),ri,gcOfLot(d,2)));
    }
    // コメント（縦結合対応: 結合グループの先頭行だけセルを作り rowspan で覆う）
    var tdC=commentTd(row,ri);
    if(tdC) tr.appendChild(gridTd(tdC,ri,gcComment(wk)));
    return tr;
  }
  // 表の範囲選択の印（行 data-ri・列 data-gc）を付ける
  function gridTd(td,ri,gc,cls){ td.dataset.ri=ri; td.dataset.gc=gc; if(cls) cls.split(' ').forEach(function(c){ td.classList.add(c); }); return td; }

  function commentTd(row,ri){
    var info=commentSpanMap[ri]||{render:true,span:1};
    if(!info.render) return null; // 上の行の rowspan が覆う
    var td=document.createElement('td'); td.className='cell-comment';
    if(info.span>1) td.rowSpan=info.span;
    var ta=document.createElement('textarea'); ta.className='txt-in'; ta.rows=1; ta.value=row.comment||'';
    ta.oninput=function(){ syncSizer(ta); }; // 打つたびに見えない写しを書き替える＝字が増えれば行ごと広がる（第42版）
    ta.onchange=function(){ if(!ta.isConnected) return;
      setCommentAt(ri, ta.value); // 結合中は全行へ反映（貼り付けと同じ書き方）
      schedulePersist();
    };
    textCell(td, ta);
    var bar=document.createElement('div'); bar.className='merge-bar';
    var rows=planData.weeks[curWeek].rows;
    if(ri+info.span<rows.length){
      var bJoin=document.createElement('button'); bJoin.textContent='⬇結合'; bJoin.title='下の行のコメント欄をこの欄に結合する';
      bJoin.onclick=function(){ pushUndo(); rows[ri+info.span].mergeUp=true; rows[ri+info.span].comment=row.comment||''; renderWeek(); };
      bar.appendChild(bJoin);
    }
    if(info.span>1){
      var bSplit=document.createElement('button'); bSplit.textContent='分離'; bSplit.title='コメント欄の結合を解除する';
      bSplit.onclick=function(){ pushUndo(); for(var k2=ri+1;k2<ri+info.span;k2++) rows[k2].mergeUp=false; renderWeek(); };
      bar.appendChild(bSplit);
    }
    td.appendChild(bar);
    return td;
  }
  function rerenderRow(ri){
    // ★作り直す前に編集中の入力欄を確定させる。確定前に行を差し替えると、切り離された古い入力欄の
    //   change が後から発火し、古い値をデータへ書き戻す（画面とデータが食い違い、後の再描画で化ける）。
    //   2026-09-14 PO の報告「にぎり盛合せ百合を選んだのに、他の作業をしていたら にぎり に戻った」。
    commitActive();
    var wk=planData.weeks[curWeek];
    var tb=document.getElementById('tbody');
    if(!wk.rows[ri]||!tb.children[ri]) { renderWeek(); return; }
    var newTr=buildRow(wk.rows[ri],ri,wk);
    tb.replaceChild(newTr,tb.children[ri]);
    updateWarn(wk);
    refreshSelHighlight();
  }

  // ---- 操作列 ----
  function opsTd(row,ri){
    var td=document.createElement('td');
    var g=document.createElement('div'); g.className='ops';
    function mk(txt,title,fn,warn,disabled){
      var b=document.createElement('button'); b.textContent=txt; b.title=title;
      if(warn) b.className='warn';
      if(disabled) b.disabled=true; else b.onclick=fn;
      g.appendChild(b);
    }
    mk('▲','上へ移動',function(){ moveRow(ri,-1); });
    mk('⧉','行を複製',function(){ dupRow(ri); });
    mk('删','一時削除（今回のみ・学習しない）',function(){ tempDelete(ri); },true);
    mk('▼','下へ移動',function(){ moveRow(ri,1); });
    mk('除','除外（全週から削除し、今後も自動で除外）',function(){ excludeRow(ri); },true, !row.name||!!row.user_added);
    mk('⇄', isDim(row)?'店内製造品（インストア）に切り替え・学習':'アウトパック（陳列のみ）に切り替え・学習',
       function(){ toggleInstoreOutpack(ri); }, false, !row.name);
    td.appendChild(g);
    return td;
  }
  function moveRow(ri,dir){
    var rows=planData.weeks[curWeek].rows;
    var to=ri+dir; if(to<0||to>=rows.length) return;
    pushUndo();
    var t=rows.splice(ri,1)[0]; rows.splice(to,0,t);
    renderWeek();
  }
  function dupRow(ri){
    var rows=planData.weeks[curWeek].rows;
    pushUndo();
    var copy=JSON.parse(JSON.stringify(rows[ri])); copy.user_added=true;
    rows.splice(ri+1,0,copy);
    renderWeek();
  }
  function tempDelete(ri){
    pushUndo();
    planData.weeks[curWeek].rows.splice(ri,1);
    renderWeek();
  }
  function excludeRow(ri){
    var row=planData.weeks[curWeek].rows[ri];
    if(!row.name||row.user_added) return;
    if(!confirm('「'+row.name+'」を全週から削除し、今後のアップロードでも自動で除外します。\nよろしいですか？（↩元に戻すで復元できます）')) return;
    pushUndo();
    var name=row.name;
    planData.weeks.forEach(function(w){ w.rows=w.rows.filter(function(r){ return !(r.name===name && !r.user_added); }); });
    planData.learned_excluded=planData.learned_excluded||[];
    if(planData.learned_excluded.indexOf(name)===-1) planData.learned_excluded.push(name);
    if(pendingLearn.excluded_products.indexOf(name)<0) pendingLearn.excluded_products.push(name); // 次の自動保存に相乗り（第40版）
    renderWeek();
  }
  function restoreRow(ri){
    var row=planData.weeks[curWeek].rows[ri];
    pushUndo();
    var name=row.name;
    planData.weeks.forEach(function(w){
      w.rows.forEach(function(r){
        if(r.name===name && !r.user_added){
          r.instore=true; r.outpack=false;
          r.days.forEach(function(dd){
            if(dd.is_active && !(parseInt(dd.evening.val,10)>0)){ dd.evening.val=parseInt(dd.morning.val,10)||0; dd.evening.is_modified=true; }
            if(dd.is_active && (dd.follow===''||dd.follow===undefined)) dd.follow='×';
          });
        }
      });
    });
    if(name){
      planData.learned_instore=planData.learned_instore||[];
      if(planData.learned_instore.indexOf(name)===-1) planData.learned_instore.push(name);
      if(pendingLearn.instore_products.indexOf(name)<0) pendingLearn.instore_products.push(name); // 次の自動保存に相乗り（第40版）
    }
    renderWeek();
  }
  function addNewRow(){
    if(!planData) return;
    pushUndo();
    var wk=planData.weeks[curWeek];
    var days=wk.dates.map(function(){ return { is_active:true, morning:{val:planData.scale_lot,is_modified:true,formula:'=$D$2'}, follow:'×', evening:{val:0,is_modified:false,formula:''} }; });
    wk.rows.push({ category:'自店インプロ', name:'', call_no:'', price:'', comment:'', user_added:true, instore:false, outpack:false, days:days });
    renderWeek();
    // 追加行の商品名へフォーカス
    var tb=document.getElementById('tbody');
    var last=tb.children[tb.children.length-1];
    if(last){ last.scrollIntoView({block:'nearest'}); var ta=last.querySelector('.cell-name textarea'); if(ta) ta.focus(); }
  }

  // ---- 完了トースト＆サーバー呼び出し（失敗を握りつぶさない） ----
  function toast(msg){
    var t=document.getElementById('toast'); t.textContent=msg; t.classList.add('show');
    clearTimeout(t._tm); t._tm=setTimeout(function(){ t.classList.remove('show'); }, 2800);
  }
  function gs(){ return google.script.run.withFailureHandler(function(e){ alert('サーバー保存でエラー: '+((e&&e.message)||e)); }); }

  // ---- サーバー呼び出しの失敗の見分け（第40版）----
  // 混み合い・一時的な失敗（ロックの順番待ち・範囲外・サービスの一時エラー・通信）は、間を空けて自動で送り直す。
  // 権限・ログインの切れなど「やり直しても変わらない」失敗は送り直さない（二重にしない型: 断られた理由が変わらない物は再送しない）。
  function classifySaveError(e){
    var m=String((e&&e.message)||(typeof e==='string'?e:'')||''); // 理由の文が無い失敗（通信が切れた等）は混雑として送り直す
    // ★第44版: 窓口の返事の種類（code）で先に見分ける（文の言い回しに頼らない）
    var code=e&&e.code;
    if(code==='SESSION') return {cat:'session',retry:false,msg:m};
    if(code==='DENIED'||code==='INPUT'||code==='SETUP'||code==='LOGIN') return {cat:'auth',retry:false,msg:m};
    if(code==='BUSY'||code==='NETWORK') return {cat:'busy',retry:true,msg:m};
    if(/Invalid session signature/i.test(m)) return {cat:'session',retry:false,msg:m};
    if(/権限|permission|許可されていません|管理されています|アクセスが拒否|access denied|not authorized/i.test(m)) return {cat:'auth',retry:false,msg:m};
    if(!m || /混み合|ロック|lock|タイムアウト|timed? ?out|範囲の座標|coordinates of the range|索引と食い違|サービス|service|内部エラー|internal error|多すぎ|too many|最大実行時間|exceeded maximum|network|ネットワーク|接続|connection|通信|http 0|failed to fetch/i.test(m)) return {cat:'busy',retry:true,msg:m};
    return {cat:'other',retry:true,msg:m};
  }
  function jitter(ms){ return Math.round(ms*(0.8+Math.random()*0.4)); } // 全店が同じ時刻に送り直さないよう、少しずらす
  var CALL_RETRY_MS=[2000,5000,10000];
  var GIVEUP_MS=30000; // 読むだけの操作は、1回の返事を 30 秒まで待つ（第42版）
  // fn=サーバーの関数名 / args=引数 / o.ok(res) / o.fail(e,cls) / o.retrying(回目, 秒, cls)＝送り直す前に呼ぶ
  // o.giveUp()＝読むだけの操作だけ: 1回の返事が 30 秒来なければ待つのをやめる（遅れて来た返事は使わない）
  function callServer(fn, args, o){
    var n=0, dead=false;
    function go(){
      var settled=false;
      var tm=o.giveUp ? setTimeout(function(){ if(settled||dead) return; dead=true; o.giveUp(); }, GIVEUP_MS) : null;
      var r=google.script.run
        .withSuccessHandler(function(res){ if(settled||dead) return; settled=true; clearTimeout(tm); if(o.ok) o.ok(res); })
        .withFailureHandler(function(e){
          if(settled||dead) return; settled=true; clearTimeout(tm);
          var c=classifySaveError(e);
          if(c.retry && n<CALL_RETRY_MS.length){ var d=jitter(CALL_RETRY_MS[n]); n++; if(o.retrying) o.retrying(n, Math.max(1,Math.round(d/1000)), c); setTimeout(go, d); return; }
          if(o.fail) o.fail(e, c);
        });
      r[fn].apply(r, args);
    }
    go();
  }
  function busyWord(c){ return c&&c.cat==='busy' ? '混み合っています' : 'うまくいきませんでした'; }
  // 読むだけの1本（送り直しなし）: 30 秒で待つのをやめて「もう一度」。o: ok(res), fail(e), title（困り顔の見出し）, retry（もう一度で呼ぶ）, close
  var GIVEUP_TEXT='30 秒たっても返事がありませんでした。通信を確かめて、もう一度お試しください。';
  function readServer(fn, args, o){
    var done=false;
    var tm=setTimeout(function(){ if(done) return; done=true; showRetry({ title:o.title, text:GIVEUP_TEXT, retry:o.retry, close:o.close }); }, GIVEUP_MS);
    var r=google.script.run
      .withSuccessHandler(function(res){ if(done) return; done=true; clearTimeout(tm); o.ok(res); })
      .withFailureHandler(function(e){ if(done) return; done=true; clearTimeout(tm); if(o.fail) o.fail(e); else failRead(e, o); });
    r[fn].apply(r, args);
  }
  // 読むだけの操作の失敗: 混み合い・通信＝同じ幕に困り顔と「もう一度」／それ以外（権限・ログインなど）＝前と同じお知らせ
  function failRead(e, o){
    var c=classifySaveError(e);
    if(c.cat==='busy'){ showRetry({ title:o.title, text:'混み合っているか、通信が切れました。少し待ってから、もう一度お試しください。', retry:o.retry, close:o.close }); return; }
    hideOverlay(); alert((o.prefix||'エラー: ')+((e&&e.message)||e));
    if(o.close) o.close();
  }

  // ---- 計画の自動保存（店舗×部門×月のスナップショット＋定番・呼出/価格の手修正・除外・店内製造の学習） ----
  // 原則5: 手が止まって4秒後に保存・保存の表示（保存中… → ✓ 自動保存 時刻 → ⏳ 送り直し → ⚠ 失敗）。
  // ★第40版: 失敗しても編集は画面に残し（未保存のまま）、間を空けて自動で送り直す（2→5→10→20→30秒、そのあと60秒ごと）。
  //   帯は「3回続けて失敗したとき」と「やり直しても変わらない失敗（権限など）」だけに出し、成功したら消す。
  //   以前は1回の失敗で「編集権限のあるアカウントで開き直して」の帯と警告を出し、成功しても帯が残っていた。
  var persistTimer=null, persistBusy=false, persistDirty=false;
  var persistTry=0, persistRetryAt=0, persistStartedAt=0, persistSlowTm=null, persistTroubled=false;
  var SAVE_RETRY_MS=[2000,5000,10000,20000,30000], SAVE_RETRY_SLOW_MS=60000, SAVE_BANNER_AFTER=3;
  // 画面で直した呼出・価格・除外・店内製造の学習は、次の自動保存に相乗りさせる（以前は直すたびに別の呼び出し）
  function newPendingLearn(){ return {custom_corrections:{}, excluded_products:[], instore_products:[]}; }
  var pendingLearn=newPendingLearn();
  function takePendingLearn(){ var p=pendingLearn; pendingLearn=newPendingLearn(); return p; }
  function restorePendingLearn(p){ // 送れなかった分を戻す（後から入った新しい方を優先）
    for(var n in p.custom_corrections) if(!(n in pendingLearn.custom_corrections)) pendingLearn.custom_corrections[n]=p.custom_corrections[n];
    p.excluded_products.forEach(function(x){ if(pendingLearn.excluded_products.indexOf(x)<0) pendingLearn.excluded_products.push(x); });
    p.instore_products.forEach(function(x){ if(pendingLearn.instore_products.indexOf(x)<0) pendingLearn.instore_products.push(x); });
  }
  function hhmmss(){ return new Date().toLocaleTimeString('ja-JP'); }
  // 保存の表示。kind: dirty / saving / ok / retry / failed
  function showSaveState(kind, info){
    var el=document.getElementById('saveStatus'); if(!el) return;
    info=info||{};
    el.className='st-'+kind;
    if(kind==='saving') el.innerHTML='<span class="mini-spin"></span>'+(info.slow?'保存中…（時間がかかっています）':'保存中…');
    else if(kind==='ok') el.textContent='✓ 自動保存 '+hhmmss();
    else if(kind==='dirty') el.textContent='… 未保存の変更';
    else if(kind==='retry') el.textContent='⏳ '+busyWord(info.cls)+'。'+info.sec+'秒後に自動で送り直します（'+info.n+'回目）';
    else if(kind==='failed') el.textContent='⚠ 保存できていません';
    el.title=(info.cls&&info.cls.msg)?('理由: '+info.cls.msg):'編集は手が止まって4秒後に自動で保存されます';
    if(flushPendingOverlay) overlayStage('変更を保存しています…'+(kind==='retry'?'（'+busyWord(info.cls)+'。'+info.n+'回目の送り直しを'+info.sec+'秒後に行います）':''));
  }
  function schedulePersist(){
    if(READ_ONLY||!planData||!planData.store_name) return; // 本部（見るだけ）は保存を送らない
    persistDirty=true;
    if(persistRetryAt){ return; }          // 送り直しの予定があれば、それを待つ（混み合っている間に早めない）
    if(!persistBusy) showSaveState('dirty');
    clearTimeout(persistTimer);
    persistTimer=setTimeout(doPersist, 4000); // 編集が止まって4秒後に保存
  }
  // 別の計画（店・月）を開いたら、前の計画の保存の状態を片付ける（関所 flushThen を通ったあと＝保存済みか、利用者が進むと決めた後）
  function resetPersistForNewPlan(){
    if(!persistBusy){ clearTimeout(persistTimer); persistTimer=null; persistRetryAt=0; persistDirty=false; }
    pendingLearn=newPendingLearn(); persistTry=0; persistTroubled=false; hideSaveBanner();
    var el=document.getElementById('saveStatus'); if(el){ el.className=''; el.textContent=''; }
  }
  function retryPersistNow(){ if(persistBusy) return; clearTimeout(persistTimer); persistRetryAt=0; doPersist(); }
  function doPersist(){
    if(READ_ONLY||!planData||!planData.store_name) return;
    if(persistBusy){ persistDirty=true; return; } // 保存中は重ねない（1件ずつ送る＝保存キュー）
    clearTimeout(persistTimer); persistTimer=null; persistRetryAt=0;
    persistBusy=true; persistDirty=false; persistStartedAt=Date.now();
    showSaveState('saving');
    clearTimeout(persistSlowTm); persistSlowTm=setTimeout(function(){ if(persistBusy) showSaveState('saving',{slow:true}); }, 8000);
    // 送る中身は「送る時点の画面のすべて」。送り直しのときも、その時点の最新を送る（途中の編集を失わない）
    var snap={ store_name:planData.store_name, region:planData.region, scale_lot:planData.scale_lot,
               department:planData.department, teiban_aggregate:planData.teiban_aggregate, weeks:planData.weeks };
    var sendLearn=takePendingLearn();
    var learn={ teiban_products:collectTeiban(), custom_corrections:sendLearn.custom_corrections,
                excluded_products:sendLearn.excluded_products, instore_products:sendLearn.instore_products };
    google.script.run
      .withSuccessHandler(function(res){ persistBusy=false; clearTimeout(persistSlowTm); onPersistOk(res); })
      .withFailureHandler(function(e){ persistBusy=false; clearTimeout(persistSlowTm); restorePendingLearn(sendLearn); onPersistFail(e); })
      .savePlanSnapshot(planData.store_name, snap, learn, planData.department, userEmail, userSignature);
  }
  function onPersistOk(res){
    var tries=persistTry, troubled=persistTroubled;
    persistTry=0; persistTroubled=false;
    hideSaveBanner();
    showSaveState('ok');
    if(troubled) toast('✓ 保存できました'+(tries?'（'+tries+'回送り直しました）':''));
    // 保存中に入った変更は続けて保存する。完了を待っている処理（画面を離れる等）があれば、待たせずすぐ続けて保存し、書き終えてから知らせる。
    if(persistDirty){ if(persistWaiters.length) doPersist(); else schedulePersist(); } else resolvePersistWaiters(true);
  }
  function onPersistFail(e){
    var c=classifySaveError(e);
    persistTry++; persistDirty=true; // 送れなかった編集は「未保存」のまま（次の送り直しで、そのときの画面ごと送る）
    if(c.retry){
      var base=persistTry<=SAVE_RETRY_MS.length ? SAVE_RETRY_MS[persistTry-1] : SAVE_RETRY_SLOW_MS;
      var d=jitter(base), sec=Math.max(1,Math.round(d/1000));
      clearTimeout(persistTimer); persistRetryAt=Date.now()+d; persistTimer=setTimeout(doPersist, d);
      showSaveState('retry',{n:persistTry, sec:sec, cls:c});
      if(persistTry>=SAVE_BANNER_AFTER){ persistTroubled=true; showSaveBanner(c); resolvePersistWaiters(false); } // 待っている画面の切り替えには「保存を確認できない」を知らせる
    } else {
      persistTroubled=true;
      showSaveState('failed',{cls:c});
      showSaveBanner(c);
      resolvePersistWaiters(false);
      if(!noSaveAlerted){ noSaveAlerted=true; alert(saveBannerText(c).replace(/<[^>]+>/g,'')); }
    }
  }
  // 帯の文言は原因ごとに分ける（混雑・権限・ログイン・そのほか）。「なぜ」と「すること」を対で書く。
  function saveBannerText(c){
    var why=c.msg?('（理由: '+escapeHtml(c.msg)+'）'):'';
    if(c.cat==='busy') return '⏳ 混み合っていて、まだ保存できていません（'+persistTry+'回送り直しました）。編集はこの画面に残っています。画面を閉じずにお待ちください。自動で送り直します。';
    if(c.cat==='auth') return '⚠ このアカウントでは保存できません'+why+'。このまま編集しても次回に残りません。編集の権限があるアカウントで開き直してください。';
    if(c.cat==='session') return '⚠ ログインの確認が切れたため、保存できません'+why+'。ページを読み込み直してから入力し直してください（いまの画面の編集は保存されていません）。';
    return '⚠ 保存できていません（'+persistTry+'回送り直しました）'+why+'。編集はこの画面に残っています。画面を閉じずにお待ちください。続くときは、この帯の文を管理者に伝えてください。';
  }
  function escapeHtml(s){ return String(s).replace(/[&<>"']/g,function(ch){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]; }); }
  function showSaveBanner(c){
    var warn=document.getElementById('bannerNoSave'); if(!warn) return;
    warn.dataset.src='save';
    warn.className='banner'+(c.cat==='busy'?' bn-busy':'');
    warn.innerHTML=saveBannerText(c); // 理由の文は escapeHtml 済み
    if(c.retry){ var rb=document.createElement('button'); rb.type='button'; rb.textContent='今すぐ送り直す'; rb.addEventListener('click', retryPersistNow); warn.appendChild(rb); } // ★第44版: 書き込みの onclick を使わない（CSP）
    warn.style.display='block';
  }
  function hideSaveBanner(){ var warn=document.getElementById('bannerNoSave'); if(warn && warn.dataset.src==='save'){ warn.style.display='none'; warn.dataset.src=''; } }
  // ★保存待ち・保存中の変更を「書き終えてから」次へ進む関所。画面を離れる・店舗を開き直す・月を切り替える前に必ず通す。
  //   以前は保存を開始するだけで完了を待たず、しかも保存中なら即時保存そのものを飛ばしていた。そのため書き終わる前に
  //   開き直すと古い保存を読み込み、手で直した商品名・呼出番号・価格が元に戻り、次の自動保存でそのまま上書きされていた
  //   （2026-09-15 PO の報告「TOPに戻って入り直すと、直した商品名・SKU・金額が元に戻る」）。
  var persistWaiters=[], flushPendingOverlay=false;
  function resolvePersistWaiters(ok){ var ws=persistWaiters.splice(0); ws.forEach(function(f){ try{ f(ok); }catch(e){} }); }
  function flushPersist(cb){
    commitActive();               // 入力中の値を確定（change → 未保存扱いになる）
    if(!planData||!planData.store_name||(!persistBusy&&!persistDirty)){ cb(true); return; } // 保存すべき変更なし
    persistWaiters.push(cb);
    if(persistBusy){ persistDirty=true; return; } // 保存中 → 完了時に続けて保存し、書き終えてから知らせる
    if(persistTry>=SAVE_BANNER_AFTER){ resolvePersistWaiters(false); return; } // 送り直しても通らない状態 → すぐ確認を出す（裏の送り直しは続く）
    clearTimeout(persistTimer); persistRetryAt=0;
    doPersist();
  }
  function flushThen(fn){
    commitActive();
    var pending=!!(planData&&planData.store_name&&(persistBusy||persistDirty)), done=false, guard=null;
    if(pending){ flushPendingOverlay=true; showOverlay('変更を保存しています…（終わるまでお待ちください）'); }
    function finish(ok){
      if(done) return; done=true; clearInterval(guard); flushPendingOverlay=false;
      if(pending) hideOverlay();
      if(!ok && !confirm('⚠ 保存を確認できませんでした（混み合っているか、通信が切れています）。\nこのまま進むと、直前の編集が失われる可能性があります。\n進みますか？（キャンセルで今の画面に残り、自動の送り直しを続けます）')) return;
      fn();
    }
    // 応答が90秒返らない時の保険（送り直しの待ちの間は数えない）
    if(pending) guard=setInterval(function(){ if(persistBusy && Date.now()-persistStartedAt>90000) finish(false); }, 1000);
    flushPersist(finish);
  }
  // 保存待ち・保存中にページを閉じる／再読み込みする時は、ブラウザの確認を出す（黙って失わない）。
  window.addEventListener('beforeunload', function(e){ if(persistBusy||persistDirty){ e.preventDefault(); e.returnValue=''; return ''; } });
  // 定番上位単品の現在リスト（現在週から収集。まとめ1行は除く）
  function collectTeiban(){
    var wk=planData.weeks[curWeek]; if(!wk) return [];
    var list=[];
    wk.rows.forEach(function(r){
      if(r.category==='定番上位単品'&&r.name&&r.name.indexOf('別途指示書通り製造')===-1)
        list.push({name:r.name, call_no:r.call_no||'', price:r.price||''});
    });
    return list;
  }
  // 企画の並び順＝設定画面で並べ替えた promoOrder が正（週の組み立て buildWeekRows と同じ順）。未知の企画は末尾。
  // ★以前は既定順を書き写した固定配列 CATEGORY_ORDER を使っており、設定で「指定インプロ→月間厳選」に並べ替えた店では、
  //   前週からコピーした月間特売が指定インプロより前（既定の位置）に入っていた（2026-09-15 PO の報告・実ブラウザで再現）。
  function catRank(c){
    var order=(promoOrder&&promoOrder.length)?promoOrder:DEFAULT_PROMO;
    var i=order.indexOf(c); if(i>=0) return i;
    i=DEFAULT_PROMO.indexOf(c); return i<0?999:order.length+i;
  }
  // rows のどこへ category の行群を差し込めば企画順に最も沿うか。
  // 各すき間について「その前にある後ろ順の行数＋その後にある前順の行数」＝並び違反を数え、最少の位置（同点なら後ろ）を返す。
  // 「行追加」で末尾に足された行など、グループから外れた行が混じっていても破綻しない。
  function insertIndexByOrder(rows, category){
    var rk=catRank(category), n=rows.length, best=n, bestV=Infinity, before=0, after=0, k;
    for(k=0;k<n;k++){ if(catRank(rows[k].category)<rk) after++; }
    for(k=0;k<=n;k++){
      if(before+after<=bestV){ bestV=before+after; best=k; }
      if(k<n){ var r=catRank(rows[k].category); if(r>rk) before++; else if(r<rk) after--; }
    }
    return best;
  }
  // カテゴリ category の行群 src を、週 cur へ丸ごと貼り付ける（cur の既存同カテゴリは置換・日数はcurに合わせる）。
  // 差し込む位置は常に「企画の並び順の設定」で決める（既存の同カテゴリ行の位置は使わない）。
  // こうすると、以前の不具合で誤った位置に入った週も、コピーし直せば正しい位置へ戻る。
  function pasteCategoryInto(cur, src, category){
    cur.rows=cur.rows.filter(function(r){ return r.category!==category; });
    var idx=insertIndexByOrder(cur.rows, category);
    var copies=src.map(function(r){
      var c=JSON.parse(JSON.stringify(r));
      c.category=category;
      // この週の日数に合わせて days を作り直す（週で日数が違う場合の保険）
      c.days=cur.dates.map(function(_,di){
        var d=(r.days||[])[di];
        return d?JSON.parse(JSON.stringify(d))
                :{is_active:false,morning:{val:0,is_modified:false,formula:''},follow:'',evening:{val:0,is_modified:false,formula:''}};
      });
      return c;
    }).filter(function(c){ return !isIdleMachineRow(c); }); // ★第41版: この週の8日間に販売の無い機械の行は作らない（サーバーと同じ決まり）
    Array.prototype.splice.apply(cur.rows,[idx,0].concat(copies));
    return copies.length;
  }
  // ---- 行の決まり（第41版・サーバーの isIdleMachineRow_ と同じ）: 表示している8日間に販売の無い・人の手の入っていない行は作らない ----
  // 人の手の印: user_added（人が足した）・touched（人が名前や数を直した）・日の is_modified（人が数を入れた）・follow_modified（追を切り替えた）
  function isIdleMachineRow(row){
    if(!row) return true;
    var ds=row.days||[], i;
    for(i=0;i<ds.length;i++) if(ds[i]&&ds[i].is_active) return false;
    if(row.user_added||row.touched) return false;
    for(i=0;i<ds.length;i++){ var d=ds[i]; if(d&&((d.morning&&d.morning.is_modified)||(d.evening&&d.evening.is_modified)||d.follow_modified)) return false; }
    return true;
  }
  function pasteInstoreInto(cur, src){ return pasteCategoryInto(cur, src, '自店インプロ'); }
  // 「前(週/月)の○○をコピー」の共通処理。第2週以降＝前週から（ローカル）。第1週＝前月の保存データから引き継ぐ（サーバー照会）。
  // category=行のカテゴリ値（例 '自店インプロ' / '月間厳選'）、label=画面文言（例 '自店インプロ' / '月間特売'）。
  function copyCategoryFromPrev(category, label){
    if(!planData||!planData.weeks||!planData.weeks[curWeek]) return;
    var cur=planData.weeks[curWeek];
    var curCnt=cur.rows.filter(function(r){ return r.category===category && r.name; }).length;
    if(curWeek>0){
      var prev=planData.weeks[curWeek-1];
      var src=prev.rows.filter(function(r){ return r.category===category && r.name; });
      if(!src.length){ alert('前の週（第'+prev.num+'週）に'+label+'の商品がありません。'); return; }
      if(!confirm('第'+prev.num+'週の'+label+' '+src.length+'品を、第'+cur.num+'週にコピーします。\n'
        +(curCnt?('※この週の現在の'+label+' '+curCnt+'品は置き換わります。\n'):'')
        +'よろしいですか？（↩元に戻す で戻せます）')) return;
      pushUndo();
      var n=pasteCategoryInto(cur, src, category);
      renderWeek();
      toast('✅ 第'+prev.num+'週の'+label+' '+n+'品をコピーしました');
    } else {
      var run=function(){
        showOverlay('前月の'+label+'を取得中…');
        readServer('getPrevMonthCategoryRows',[planData.store_name, planData.department, category, userEmail, userSignature],{
          title:'前月の'+label+'を読めませんでした', prefix:'取得エラー: ', retry:run,
          ok:function(res){
            hideOverlay();
            if(!res||!res.rows||!res.rows.length){ alert('前月の保存データに'+label+'が見つかりませんでした。\n（前月をこのアプリで計画・保存していれば引き継げます）'); return; }
            if(!confirm('前月（'+(res.month||'?')+'）の'+label+' '+res.rows.length+'品を、第'+cur.num+'週にコピーします。\n'
              +(curCnt?('※この週の現在の'+label+' '+curCnt+'品は置き換わります。\n'):'')
              +'よろしいですか？（↩元に戻す で戻せます）')) return;
            pushUndo();
            var n=pasteCategoryInto(cur, res.rows, category);
            renderWeek();
            toast('✅ 前月（'+res.month+'）の'+label+' '+n+'品をコピーしました');
          } });
      };
      run();
    }
  }
  function copyInstorePromoFromPrev(){ copyCategoryFromPrev('自店インプロ','自店インプロ'); }
  // 月間特売＝カテゴリ '月間厳選'。自店インプロ以上に固定的なので前週データをそのまま引き継ぐ（PO の要望 2026-07）。
  function copyMonthlySpecialFromPrev(){ copyCategoryFromPrev('月間厳選','月間特売'); }
  // ※月をまたぐ境界週の「広告・４時の市」は、読み込み時にサーバー(autoCarryPrevMonthBoundary)が前月保存から
  //   自動反映。月間特売は engine 側で前月欄を非表示。自店インプロは手動（前週コピー）。＝手動の引き継ぎボタンは廃止。
  // この週の月間特売だけを「最新の取込サマリー」で取り直す（計画数・自店インプロ・広告など他の手入力は保持）。
  // 「前月コピー」が別月の保存を引いてしまう問題の正しい代替。保持で古い月間が残った時に、サマリー通りへ戻す。
  // 仕組み: rebuildWeekFresh でこの週を最新サマリーから組み直し、その月間厳選行だけを現在の週へ載せ替える。
  function refreshMonthlyFromSummary(){
    if(!planData||!planData.weeks||!planData.weeks[curWeek]) return;
    var cur=planData.weeks[curWeek];
    var curCnt=cur.rows.filter(function(r){ return r.category==='月間厳選' && r.name; }).length;
    if(!confirm('第'+cur.num+'週の月間特売を、最新の取込サマリーの内容で取り直します。\n'
      +(curCnt?('※この週の現在の月間特売 '+curCnt+'品は置き換わります。\n'):'')
      +'（計画数・自店インプロ・広告内容など、月間特売以外の手入力はそのまま保持します）\nよろしいですか？（↩元に戻すで戻せます）')) return;
    var store=planData.store_name, scale=planData.scale_lot, teiban=!!planData.teiban_aggregate;
    var run=function(){
      showOverlay('第'+cur.num+'週の月間特売を最新サマリーで取り直しています...');
      readServer('rebuildWeekFresh',[store, region, scale, teiban, planData.department, promoOrder, cur.num],{
        title:'月間特売を取り直せませんでした', prefix:'取り直しエラー: ', retry:run,
        ok:function(fresh){
          hideOverlay();
          if(!fresh||!fresh.rows){ alert('取り直しに失敗しました。'); return; }
          var mSrc=fresh.rows.filter(function(r){ return r.category==='月間厳選' && r.name; });
          if(!mSrc.length){ alert('最新サマリーに、この週の月間特売が見つかりませんでした。\n（サマリーの月間特売セクションが空か、日付範囲がこの週に掛かっていない可能性）'); return; }
          pushUndo();
          var n=pasteCategoryInto(cur, mSrc, '月間厳選');
          renderWeek();
          doPersist();
          toast('✅ 第'+cur.num+'週の月間特売 '+n+'品を最新サマリーで取り直しました（他の手入力は保持）');
        } });
    };
    run();
  }
  // 復元バナー: どの週(ページ)を編集保持したかを表示（週単位マージ復元）
  function updateRestoreBanner(){
    var banner=document.getElementById('bannerRestore');
    var msg=document.getElementById('bannerRestoreMsg');
    var pw=(planData&&planData.preserved_weeks)||[];
    if(planData&&planData.restored_from_saved){
      var wlist=pw.length?('第'+pw.map(function(x){ return escapeHtml(x); }).join('・')+'週'):'一部の週'; // 保存から戻る値＝字として出す
      if(msg) msg.innerHTML='💾 編集済みの'+wlist+'は前回の内容を保持しました（アップロードでは上書きしません）。'
        +'最新サマリーで作り直したい週は、その週を開いて「🔄 作り直す ▾」→「この週を最新で作り直す」を押してください。';
      banner.style.display='block';
    } else {
      banner.style.display='none';
    }
  }
  // 「この週を最新サマリーで作り直す」＝任意上書き（オプトイン）。この週の手編集だけ破棄、他週は不変。
  function rebuildThisWeek(){
    if(!planData||!planData.weeks||!planData.weeks[curWeek]) return;
    var wk=planData.weeks[curWeek];
    if(!confirm('第'+wk.num+'週を最新の取込サマリーから作り直します。\nこの週に入力・編集した内容は破棄されます（他の週には影響しません）。\nよろしいですか？')) return;
    var store=planData.store_name, scale=planData.scale_lot, teiban=!!planData.teiban_aggregate;
    var run=function(){
      showOverlay('第'+wk.num+'週を最新サマリーで作り直しています...');
      readServer('rebuildWeekFresh',[store, region, scale, teiban, planData.department, promoOrder, wk.num],{
        title:'第'+wk.num+'週を作り直せませんでした', prefix:'作り直しエラー: ', retry:run,
        ok:function(fresh){
          hideOverlay();
          if(!fresh){ alert('作り直しに失敗しました。'); return; }
          pushUndoRaw(); // 作り直し自体もUndoできるようにする（editedフラグは付けない）
          planData.weeks[curWeek]=fresh; // edited:false のフレッシュ週で置換
          doPersist();                   // 保持状態を即保存（次回アップロードでもこの週は最新扱い）
          renderWeek();
          toast('第'+wk.num+'週を最新サマリーで作り直しました');
        } });
    };
    run();
  }
  // Undo記録だけ（editedフラグを立てない版。作り直し操作用）
  function pushUndoRaw(){ undoStack.push(JSON.stringify(planData.weeks)); if(undoStack.length>30) undoStack.shift(); updateUndoBtn(); }

  // 「最新番号表で作り直す＋前週(第1週なら前月)の月間特売・自店インプロを引き継ぐ」ワンクリック版。
  // PO の運用(2026-07-24): 1〜3週目を旧番号表で発行済み→4週目以降を新番号表で作りつつ、月間特売の
  // 計画数と自店インプロ全情報だけは前週から引き継ぎたい。作り直し(新番号表)＋2カテゴリ引継ぎを一括で行う。
  function rebuildKeepFixed(){
    if(!planData||!planData.weeks||!planData.weeks[curWeek]) return;
    var wk=planData.weeks[curWeek];
    var srcLabel=(curWeek>0)?('第'+planData.weeks[curWeek-1].num+'週'):'前月';
    if(!confirm('第'+wk.num+'週を最新の取込サマリー・番号表で作り直します。\n'
      +'ただし「月間特売の計画数」と「自店インプロ」は '+srcLabel+' の内容を引き継ぎます。\n'
      +'（広告・定番などその他は新番号表の最新内容になります）\nよろしいですか？（↩元に戻すで戻せます）')) return;
    var store=planData.store_name, scale=planData.scale_lot, teiban=!!planData.teiban_aggregate, wi=curWeek;
    // 読む3本（作り直した週・前月の月間・前月の自店インプロ）を全部受け取ってから、画面の週を置き換える（途中で止めても週は変わらない）
    var run=function(){
      showOverlay('第'+wk.num+'週を作り直して、月間特売・自店インプロを引き継いでいます...');
      var o={ title:'第'+wk.num+'週を作り直せませんでした', prefix:'作り直しエラー: ', retry:run };
      readServer('rebuildWeekFresh',[store, region, scale, teiban, planData.department, promoOrder, wk.num], Object.assign({}, o, { ok:function(fresh){
        if(!fresh){ hideOverlay(); alert('作り直しに失敗しました。'); return; }
        function apply(mRows, iRows, label){
          pushUndoRaw();
          var mn=(mRows&&mRows.length)?pasteCategoryInto(fresh, mRows, '月間厳選'):0;
          var inn=(iRows&&iRows.length)?pasteCategoryInto(fresh, iRows, '自店インプロ'):0;
          planData.weeks[wi]=fresh; // 新番号表のフレッシュ週で置換
          finishRebuildKeep(wk, mn, inn, label);
        }
        if(wi>0){
          // 前週(ローカル)から月間特売・自店インプロを引き継ぐ
          var prev=planData.weeks[wi-1];
          apply(prev.rows.filter(function(r){return r.category==='月間厳選'&&r.name;}), prev.rows.filter(function(r){return r.category==='自店インプロ'&&r.name;}), srcLabel);
          return;
        }
        // 第1週＝前月の保存データから引き継ぐ（月間→自店インプロの順に照会。前月の読みの失敗は 0 品として続ける＝前と同じ）
        var cats=function(cat, next){ readServer('getPrevMonthCategoryRows',[planData.store_name, planData.department, cat, userEmail, userSignature],
          Object.assign({}, o, { ok:function(res){ next(res&&res.rows); }, fail:function(){ next(null); } })); };
        cats('月間厳選', function(mRows){ cats('自店インプロ', function(iRows){ apply(mRows, iRows, '前月の保存'); }); });
      } }));
    };
    run();
  }
  function finishRebuildKeep(wk, mn, inn, srcLabel){
    doPersist(); renderWeek(); hideOverlay();
    toast('✅ 第'+wk.num+'週を新番号表で作り直し、'+srcLabel+'の月間特売'+mn+'品・自店インプロ'+inn+'品を引き継ぎました');
  }

  // 実行アカウント・学習の保存可否・保存先を表示（「学習がまた出る」時の切り分け）
  var noSaveAlerted=false;
  function loadAccountInfo(){
    var el=document.getElementById('acctInfo'); if(!el) return;
    el.textContent='アカウント確認中…';
    google.script.run.withSuccessHandler(applyAccountInfo).withFailureHandler(function(){ el.textContent=''; }).getAccountInfo(userEmail, userSignature);
  }
  // ★第44版: だれか・役割・保存できるかは窓口が決めた値。字は textContent で出す（窓口の値でも HTML として読まない）
  function applyAccountInfo(a){
    var el=document.getElementById('acctInfo'); if(!el) return;
    if(!a){ el.textContent=''; return; }
    if(a.canWrite===false) READ_ONLY=true;
    var who=(a.roleLabel||'')+(a.store?('（'+a.store+'）'):'');
    var save=a.canWrite?'✅ 保存できます':'👀 見るだけ（保存されません）';
    el.textContent='👤 '+(a.email||'(不明)')+'　'+who+'　'+save+(a.ssId?('　／ 保存先: '+(a.ssName||'?')+'（ID '+String(a.ssId).slice(0,8)+'…）'):'');
    el.style.color=a.canWrite?'':'#b91c1c';
    // 見るだけのアカウントは、表の上に帯（直しても残らないことを先に知らせる）
    var warn=document.getElementById('bannerNoSave');
    if(warn && warn.dataset.src!=='save'){
      if(a.canWrite){ if(warn.dataset.src==='acct'){ warn.style.display='none'; warn.dataset.src=''; } }
      else {
        warn.dataset.src='acct'; warn.className='banner';
        warn.textContent='👀 本部のアカウントは見るだけです。表を直しても保存されません（出力・印刷用PDF・学習の管理の解除も使えません）。';
        warn.style.display='block';
      }
    }
  }

  // 印刷用PDF一括出力: この週の日別＋自店インプロを各シート=1ページの1PDFにまとめて開く
  // ★第44版: 窓口が PDF の中身（base64）を返す（店のアカウントは PO のドライブのファイルを開けないため）。この画面の中で PDF にして開く
  var pdfObjUrl=null;
  function pdfBlobUrl(b64){
    var bin=atob(b64), bytes=new Uint8Array(bin.length);
    for(var i=0;i<bin.length;i++) bytes[i]=bin.charCodeAt(i);
    if(pdfObjUrl){ try{ URL.revokeObjectURL(pdfObjUrl); }catch(e){} }
    pdfObjUrl=URL.createObjectURL(new Blob([bytes],{type:'application/pdf'}));
    return pdfObjUrl;
  }
  function genDoneShow(msg, note, link, save, pdfBtn){
    document.getElementById('genDoneMsg').textContent=msg;
    document.getElementById('genDoneNote').textContent=note;
    var a=document.getElementById('genDoneLink'), s=document.getElementById('genDoneSave'), p=document.getElementById('genDonePdf');
    var safe=function(u){ return /^blob:/.test(String(u||'')) || /^https:\/\/(docs|drive)\.google\.com\//.test(String(u||'')); }; // 開くのはこの画面で作った PDF か Google のファイルだけ
    if(link && !safe(link.href)) link=null;
    if(save && !/^blob:/.test(String(save.href||''))) save=null;
    if(link){ a.href=link.href; a.textContent=link.text; a.style.display='inline-block'; } else { a.removeAttribute('href'); a.style.display='none'; }
    if(save){ s.href=save.href; s.download=save.name; s.style.display='inline-block'; } else { s.removeAttribute('href'); s.style.display='none'; }
    p.style.display=pdfBtn?'inline-block':'none';
    document.getElementById('genDone').style.display='flex';
  }
  function exportPrintPdf(skipConfirm){
    if(!planData||!planData.weeks||!planData.weeks[curWeek]) return;
    if(READ_ONLY){ toast('本部のアカウントは見るだけです（印刷用PDFは店のアカウントで）'); return; }
    var wk=planData.weeks[curWeek];
    if(skipConfirm!==true && !confirm('第'+wk.num+'週の日別シート（月〜日＋自店インプロ）を、1つの印刷用PDF（各シート＝1ページ）にまとめます。\n※先に「📤 この週を出力」で最新のシートを作っておいてください。\n作成しますか？')) return;
    showOverlay('印刷用PDFを準備中…');
    gs().withSuccessHandler(function(res){
      hideOverlay();
      if(!res||(!res.pdf&&!res.url)){ alert('PDFを作成できませんでした。先に「📤 この週を出力」してから実行してください。'); return; }
      // 「前週が混ざる」不具合の切り分け用に、実際にPDFへ入ったシート名と版番号を表示する。
      // 期待＝この週の8枚だけ。別の週の名前が混じっていたら混入、枚数どおりならページ分割の問題。
      var sn=(res.sheets||[]).join(' / ');
      var msg='🖨️ 印刷用PDFの準備ができました（'+res.pages+'ページ／版 '+(res.build||'?')+'）'+(sn?' ｜ 収録: '+sn:'');
      if(res.pdf){
        var href=pdfBlobUrl(res.pdf);
        genDoneShow(msg, '開いたPDFの印刷ボタン（または Ctrl+P）で印刷できます。', { href:href, text:'📄 PDFを開いて印刷' }, { href:href, name:res.name||('週間販売計画_第'+wk.num+'週.pdf') }, false);
      } else genDoneShow(msg, '', { href:res.url, text:'📄 PDFをダウンロードして印刷' }, null, false);
    }).withFailureHandler(function(e){ hideOverlay(); alert('PDF作成エラー: '+((e&&e.message)||e)); })
      .exportWeekPrintPdf(planData.store_name, planData.department, wk.num, userEmail, userSignature, wk.dates);
  }

  // 出力済みの週間計画シートを読み戻して編集画面に復元する（手入力が消えた時の復旧）
  function restoreFromOutput(){
    if(!planData||!planData.store_name) return;
    if(!confirm('以前「📤 この週を出力」で作った週間計画シートを読み込んで、編集画面に復元します。\n（出力した週の計画が、いまの画面に上書きで戻ります）\nよろしいですか？')) return;
    var run=function(){
    showOverlay('出力シートから復元しています...');
    readServer('restoreFromOutputSheets',[planData.store_name, planData.department, userEmail, userSignature],{
      title:'出力シートを読めませんでした', prefix:'復元エラー: ', retry:function(){ run(); }, ok:function(res){
      hideOverlay();
      if(!res||!res.weeks||!res.count){
        alert('復元できる出力シート（○○_週間計画_第N週）が見つかりませんでした。\n一度も「📤 この週を出力」していない場合は復元できません。');
        return;
      }
      pushUndoRaw();
      var restored=[];
      res.weeks.forEach(function(fw){
        // 週番号で対応づけて置換。無ければ日付一致、それも無ければ追加。
        var idx=-1;
        for(var i=0;i<planData.weeks.length;i++){ if(planData.weeks[i].num===fw.num){ idx=i; break; } }
        if(idx<0){ var key=(fw.dates||[]).join(','); for(var j=0;j<planData.weeks.length;j++){ if((planData.weeks[j].dates||[]).join(',')===key){ idx=j; break; } } }
        fw.edited=true; // 復元した内容は保持対象
        if(idx>=0) planData.weeks[idx]=fw; else planData.weeks.push(fw);
        restored.push('第'+fw.num+'週');
      });
      planData.weeks.sort(function(a,b){ return (a.num||0)-(b.num||0); });
      if(curWeek>=planData.weeks.length) curWeek=0;
      doPersist();        // 復元結果を保存データにも書き戻す（次回開いても復元済みに）
      renderWeek();
      alert('出力シートから復元しました：'+restored.join('・')+'\n内容を確認し、必要なら「📤 この週を出力」で確定してください。');
    } });
    };
    run();
  }


  // ---- 読み取りの確認・学習（チェックボックスで複数選択→一括判定） ----
  var triageOpen=false;
  function toggleTriage(){
    triageOpen=!triageOpen;
    document.getElementById('triageBody').style.display=triageOpen?'block':'none';
    document.getElementById('triageArrow').textContent=triageOpen?'▲ 閉じる':'▼ 開く';
  }
  function collectTriage(){
    var map={}, order=[];
    planData.weeks.forEach(function(w){ w.rows.forEach(function(r){
      if(!r.name||r.user_added||r.instore||r.outpack) return;
      if((r.call_no||'').trim()) return;
      if(r.category==='定番上位単品'||r.category==='自店インプロ') return;
      if(map[r.name]===undefined){ map[r.name]={name:r.name,category:r.category}; order.push(r.name); }
    });});
    return order.map(function(n){return map[n];});
  }
  function renderTriage(){
    var items=collectTriage();
    var panel=document.getElementById('triagePanel');
    document.getElementById('triageCount').textContent=items.length;
    if(!items.length){ panel.style.display='none'; return; }
    panel.style.display='block';
    var list=document.getElementById('triageList'); list.innerHTML='';
    document.getElementById('triageAll').checked=false;
    items.forEach(function(it){
      var row=document.createElement('label'); row.className='tri-row';
      var ck=document.createElement('input'); ck.type='checkbox'; ck.className='tri-ck'; ck.value=it.name;
      ck.onchange=updateTriSelCount;
      var nm=document.createElement('b'); nm.textContent=it.name;
      var meta=document.createElement('span'); meta.className='muted'; meta.textContent='['+it.category+']';
      row.appendChild(ck); row.appendChild(nm); row.appendChild(meta);
      list.appendChild(row);
    });
    updateTriSelCount();
  }
  function triageSelectAll(on){
    document.querySelectorAll('#triageList .tri-ck').forEach(function(c){ c.checked=on; });
    updateTriSelCount();
  }
  function updateTriSelCount(){
    var n=document.querySelectorAll('#triageList .tri-ck:checked').length;
    document.getElementById('triageSelCount').textContent=n+'件選択';
  }
  var TRIAGE_LABELS={keep:'商品として使う（店内製造品）',split:'複数の商品に分割',outpack:'アウトパック（陳列のみ）',
                     store_exclude:'この店では作らない',comment:'コメント・説明文（商品でない）',unit:'単位・価格の断片（商品でない）'};
  function applyTriageBulk(){
    var names=[]; document.querySelectorAll('#triageList .tri-ck:checked').forEach(function(c){ names.push(c.value); });
    var act=document.getElementById('triageAction').value;
    if(!names.length){ alert('対象の行にチェックを入れてください。'); return; }
    if(!act){ alert('「扱い」をプルダウンから選んでください。'); return; }
    if(!confirm(names.length+'件を『'+TRIAGE_LABELS[act]+'』として処理します。\n\n・'+names.slice(0,12).join('\n・')+(names.length>12?'\n…ほか'+(names.length-12)+'件':'')+'\n\nよろしいですか？（↩元に戻すで表示は復元できます）')) return;
    pushUndo();
    var done=0, failed=[];
    var b=newBatch(); // 何件あってもサーバー送信は1回（同時実行数の上限対策）
    names.forEach(function(name){
      var ok=true;
      if(act==='keep') applyKeepCore(name,b);
      else if(act==='outpack') applyOutpackCore(name,b);
      else if(act==='store_exclude') applyExcludeCore(name,b);
      else if(act==='comment') applyGlobalKindCore(name,'non_products',b);
      else if(act==='unit') applyGlobalKindCore(name,'units',b);
      else if(act==='split') ok=applySplitCore(name,b);
      if(ok) done++; else failed.push(name);
    });
    sendLearnBatch(b);
    renderWeek();
    toast('✅ '+done+'件を『'+TRIAGE_LABELS[act]+'』として学習しました'+(failed.length?'（分割できず: '+failed.length+'件）':''));
    if(failed.length) alert('次の行は複数商品を検出できず分割できませんでした。商品名マスで直接編集してください:\n・'+failed.join('\n・'));
  }

  // ---- 学習アクションの本体（画面内の変更＋バッチへの蓄積のみ。サーバー送信はしない） ----
  // サーバーへの送信は sendLearnBatch() で必ず「1回」にまとめる。
  // 項目ごとに google.script.run を発射すると、Google の同時実行数上限
  // 「このアカウントでは同時に実行中のスクリプトが多すぎます」エラーになるため。
  function newBatch(){ return {instore_products:[],excluded_products:[],outpacks:[],non_products:[],units:[],unlearn_instore:[],unlearn_outpacks:[],split_rules:{},_n:0}; }
  function sendLearnBatch(batch){
    if(!batch||!batch._n) return;
    if(READ_ONLY) return; // 本部（見るだけ）は学習を送らない
    // ★第44版: 全店共通の学習（アウトパック・コメント・単位）は全店に効く＝管理者だけ。店のアカウントは、この店の表（自動保存）だけ直す
    if(window.SJ && SJ.principal && SJ.principal.role!=='PO'){
      var g=batch.outpacks.length+batch.non_products.length+batch.units.length;
      batch.outpacks=[]; batch.non_products=[]; batch.units=[]; batch.unlearn_outpacks=[];
      if(g) setTimeout(function(){ toast('この店の表だけ直しました（全店共通の学習は管理者だけ・表は自動で保存します）'); }, 0); // 呼んだ側の「学習しました」の後に出す
      if(!(batch.instore_products.length||batch.excluded_products.length||batch.unlearn_instore.length||Object.keys(batch.split_rules).length)) return;
    }
    callServer('learnBatch',[batch,planData.store_name,planData.department,userEmail,userSignature],{
      retrying:function(n,sec,c){ toast('⏳ 学習の保存: '+busyWord(c)+'。'+sec+'秒後に送り直します（'+n+'回目）'); },
      fail:function(e,c){ alert('⚠ 学習を保存できませんでした（'+((e&&e.message)||e)+'）。\n画面の表示は変わっていますが、次回には残りません。少し待ってから、同じ操作をもう一度してください。'); }
    });
  }
  // 店内製造品（インストア）にする: 同じ名前の行は全部（人が足した行・複製した行も＝押した行が必ず替わる・第46版）。
  // 夕・追の初めの値を入れるのは、薄い見た目（アウトパック）から戻る行だけ（ほかの分類の同じ名前の行の数は替えない・第46版）
  function applyKeepCore(name,batch){
    planData.weeks.forEach(function(w){ w.rows.forEach(function(r){
      if(r.name===name){ var wasDim=isDim(r); r.instore=true; r.outpack=false;
        if(wasDim) r.days.forEach(function(dd){ if(dd.is_active){ var ev=dd.evening.val; var evOn=(ev==='◯'||ev==='○'||parseInt(ev,10)>0);
          if(!evOn){ dd.evening.val=parseInt(dd.morning.val,10)||0; dd.evening.is_modified=true; }
          if(dd.follow===''||dd.follow===undefined) dd.follow='×'; } }); }
    });});
    planData.learned_instore=planData.learned_instore||[];
    if(planData.learned_instore.indexOf(name)===-1) planData.learned_instore.push(name);
    batch.instore_products.push(name);
    batch.unlearn_outpacks.push(name); // アウトパック学習と排他
    batch._n++;
  }
  // アウトパック（陳列のみ）にする: 同じ名前の行は全部（人が足した行・複製した行も・第46版）
  function applyOutpackCore(name,batch){
    planData.weeks.forEach(function(w){ w.rows.forEach(function(r){
      if(r.name===name){ r.outpack=true; r.instore=false;
        r.days.forEach(function(dd){ if(dd.is_active){ dd.follow=''; dd.evening.val=0; dd.evening.is_modified=true; } }); }
    });});
    planData.learned_instore=(planData.learned_instore||[]).filter(function(x){return x!==name;});
    batch.outpacks.push(name);
    batch.unlearn_instore.push(name); // インストア学習と排他
    batch._n++;
  }
  function applyExcludeCore(name,batch){
    planData.weeks.forEach(function(w){ w.rows=w.rows.filter(function(r){ return !(r.name===name&&!r.user_added); }); });
    planData.learned_excluded=planData.learned_excluded||[];
    if(planData.learned_excluded.indexOf(name)===-1) planData.learned_excluded.push(name);
    batch.excluded_products.push(name);
    batch._n++;
  }
  function applyGlobalKindCore(name,kind,batch){
    planData.weeks.forEach(function(w){ w.rows=w.rows.filter(function(r){ return !(r.name===name&&!r.user_added); }); });
    batch[kind].push(name);
    batch._n++;
  }
  // 分割: 行を分割し、「元テキスト→分割結果」をひとかたまりで学習（次回取込から自動で分割される）
  function applySplitCore(name,batch){
    var parts=splitSmart(name);
    if(!parts) return false;
    planData.weeks.forEach(function(w){
      for(var i=w.rows.length-1;i>=0;i--){
        var r=w.rows[i];
        if(r.name!==name||r.user_added) continue;
        var newRows=parts.map(function(p){
          var cp=JSON.parse(JSON.stringify(r));
          cp.name=p.name; if(p.price) cp.price=p.price; cp.call_no='';
          return cp;
        });
        Array.prototype.splice.apply(w.rows,[i,1].concat(newRows));
      }
    });
    batch.split_rules[name]=parts;
    batch._n++;
    return true;
  }

  // ---- 単体操作のラッパー（確認→実行→1回送信→描画→トースト） ----
  function markKeep(name){ pushUndo(); var b=newBatch(); applyKeepCore(name,b); sendLearnBatch(b); renderWeek(); toast('✅ 「'+name+'」を店内製造品として学習しました'); }
  function markOutpackByName(name){ pushUndo(); var b=newBatch(); applyOutpackCore(name,b); sendLearnBatch(b); renderWeek(); toast('✅ 「'+name+'」をアウトパック（陳列のみ）として学習しました'); }
  function markExcludeByName(name){
    if(!confirm('「'+name+'」を『この店では作らない』として学習します。\n全ての週から削除され、この店舗（この部門）の次回取込から自動で除外されます。\nよろしいですか？')) return;
    pushUndo(); var b=newBatch(); applyExcludeCore(name,b); sendLearnBatch(b); renderWeek(); toast('✅ 「'+name+'」をこの店の除外として学習しました');
  }
  function markGlobalKind(name,kind,label){
    if(!confirm('「'+name+'」を『'+label+'』として学習します。\n全ての週から削除され、全店舗（この部門）の次回取込から自動で除外されます。\nよろしいですか？')) return;
    pushUndo(); var b=newBatch(); applyGlobalKindCore(name,kind,b); sendLearnBatch(b); renderWeek(); toast('✅ 「'+name+'」を'+label+'として学習しました');
  }
  function splitByName(name){
    var parts=splitSmart(name);
    if(!parts){ alert('この行からは複数の商品を検出できませんでした。\n商品名のマスを直接編集して分けてください。'); return; }
    if(!confirm(parts.length+'個に分割し、この分割の仕方を学習します（次回から自動で分割）:\n・'+parts.map(function(p){return p.name+(p.price?'　'+p.price:'');}).join('\n・'))) return;
    pushUndo();
    var b=newBatch();
    if(applySplitCore(name,b)){ sendLearnBatch(b); renderWeek(); toast('✅ '+parts.length+'個に分割し、分割の仕方を学習しました'); }
  }
  // 「商品A 299円 商品B 199円」のような混在行を商品単位に分割する
  function splitSmart(text){
    var t=String(text||'').replace(/\s+/g,' ').trim();
    function hasJp(s){return /[ぁ-んァ-ヶー一-鿿a-zA-Z]/.test(s);}
    var chunks=t.match(/.+?[\d,，０-９]+\s*円/g);
    if(chunks&&chunks.length>=2){
      var out=[];
      chunks.forEach(function(c){
        c=c.replace(/^[・･、\s]+/,'').trim();
        var pm=c.match(/([\d,，０-９]+\s*円)\s*$/);
        var price=pm?pm[1].replace(/\s+/g,''):'';
        var nm=pm?c.slice(0,pm.index).trim():c;
        nm=nm.replace(/[・･、\s]+$/,'');
        var qm=nm.match(/([\d０-９]+\s*(?:個|本|枚|パック|袋|貫|切|尾|串|g|ｇ)\s*入?り?)\s*$/);
        if(qm){ if(price) price=price+'/'+qm[1].replace(/\s+/g,''); nm=nm.slice(0,qm.index).trim(); }
        if(nm&&hasJp(nm)) out.push({name:nm,price:price});
      });
      if(out.length>=2) return out;
    }
    var parts=t.split(/[・･、]/).map(function(s){return s.trim();}).filter(hasJp);
    if(parts.length>=2) return parts.map(function(p){return {name:p,price:''};});
    return null;
  }
  // インストア⇔アウトパックの切り替え（操作列の⇄ボタン）
  function toggleInstoreOutpack(ri){
    var row=planData.weeks[curWeek].rows[ri];
    if(!row.name){ alert('商品名が空の行は切り替えできません。'); return; }
    if(isDim(row)) markKeep(row.name);        // 淡色（アウトパック/未一致）→店内製造品へ
    else markOutpackByName(row.name);          // 通常/インストア→アウトパックへ
  }

  // ---- 学習の管理（一覧・解除） ----
  function openLearnMgr(){
    if(!planData) return;
    document.getElementById('learnMgr').style.display='flex';
    document.getElementById('learnMgrBody').textContent='読み込み中...';
    learnMgrRefresh();
  }
  function closeLearnMgr(){ document.getElementById('learnMgr').style.display='none'; }
  function learnMgrRefresh(){
    gs().withSuccessHandler(renderLearnMgr).getLearningOverview(planData.store_name,planData.department,userEmail,userSignature); // ★第40版: email・署名の抜けを直した
  }
  function renderLearnMgr(ov){
    var body=document.getElementById('learnMgrBody'); body.innerHTML='';
    // 一括操作バー（チェックした学習をまとめて解除）
    var bar=document.createElement('div');
    bar.style.cssText='display:flex;align-items:center;gap:.7rem;padding:.4rem 0;border-bottom:2px solid #e2e8f0;position:sticky;top:'+document.getElementById('lmHead').offsetHeight+'px;background:#fff;z-index:2';
    var allLb=document.createElement('label'); allLb.style.cssText='display:flex;align-items:center;gap:.3rem;margin:0;font-weight:600;font-size:.82rem';
    var allCk=document.createElement('input'); allCk.type='checkbox'; allCk.style.cssText='width:15px;height:15px';
    allCk.onchange=function(){ document.querySelectorAll('#learnMgrBody .lm-ck').forEach(function(c){ c.checked=allCk.checked; }); lmUpdateCount(); };
    allLb.appendChild(allCk); allLb.appendChild(document.createTextNode('全選択'));
    var cnt=document.createElement('span'); cnt.className='muted'; cnt.id='lmSelCount'; cnt.textContent='0件選択';
    var bulkBtn=document.createElement('button'); bulkBtn.textContent='チェックした学習を一括解除';
    bulkBtn.style.cssText='margin-left:auto;border:1px solid #fca5a5;color:#b91c1c;background:#fff;border-radius:5px;font-size:.8rem;padding:.3rem .9rem;cursor:pointer;font-weight:600';
    bulkBtn.onclick=lmBulkUnlearn;
    bar.appendChild(allLb); bar.appendChild(cnt); bar.appendChild(bulkBtn);
    if(!READ_ONLY) body.appendChild(bar); // 本部（見るだけ）は一覧だけ
    var secs=[
      ['【店舗】この店では作らない（除外）','store','excluded_products',ov.store.excluded_products],
      ['【店舗】店内製造品（インストア）','store','instore_products',ov.store.instore_products],
      ['【店舗】分割の学習（元テキスト）','store','split_rules',ov.store.split_sources],
      ['【店舗】呼出・価格の手修正','store','custom_corrections',ov.store.correction_names],
      ['【店舗】定番上位単品','store','teiban_products',ov.store.teiban_names],
      ['【店舗】商品コメント','store','product_comments',ov.store.comment_names],
      ['【全店・部門】コメント・説明文（商品でない）','global','non_products',ov.global.non_products],
      ['【全店・部門】単位・価格の断片（商品でない）','global','units',ov.global.units],
      ['【全店・部門】アウトパック（陳列のみ）','global','outpacks',ov.global.outpacks],
      ['【全店・部門】一般名称（総称で残す）','global','general_names',ov.global.general_names]
    ];
    var any=false;
    secs.forEach(function(s){
      var names=s[3]||[];
      if(!names.length) return;
      any=true;
      var h=document.createElement('div');
      h.innerHTML='<b>'+s[0]+'</b>　<span class="muted">'+names.length+'件</span>';
      h.style.cssText='margin:.7rem 0 .25rem;border-bottom:2px solid #e2e8f0;padding-bottom:.2rem';
      body.appendChild(h);
      names.forEach(function(name){
        var row=document.createElement('label');
        row.style.cssText='display:flex;align-items:center;gap:.5rem;padding:.16rem 0;font-size:.85rem;border-bottom:1px dotted #f1f5f9;cursor:pointer';
        var sp=document.createElement('span'); sp.textContent=name; sp.style.wordBreak='break-all';
        // ★第44版: 解除できるのは、本部（見るだけ）以外で、全店共通の学習は管理者だけ（窓口も同じ所で断る）
        if(READ_ONLY || (s[1]==='global' && window.SJ && SJ.principal && SJ.principal.role!=='PO')){ row.style.cursor='default'; row.appendChild(sp); body.appendChild(row); return; }
        var ck=document.createElement('input'); ck.type='checkbox'; ck.className='lm-ck';
        ck.style.cssText='width:14px;height:14px;flex:none';
        ck.dataset.scope=s[1]; ck.dataset.kind=s[2]; ck.dataset.name=name;
        ck.onchange=lmUpdateCount;
        var btn=document.createElement('button'); btn.textContent='解除';
        btn.title='この学習を取り消す（次回の取込・計画作成から反映）';
        btn.style.cssText='margin-left:auto;flex:none;border:1px solid #fca5a5;color:#b91c1c;background:#fff;border-radius:4px;font-size:.75rem;padding:.15rem .6rem;cursor:pointer';
        btn.onclick=function(ev){
          ev.preventDefault(); ev.stopPropagation();
          if(!confirm('「'+name+'」の学習（'+s[0]+'）を解除しますか？')) return;
          gs().withSuccessHandler(function(){ toast('✅ 学習を解除しました（次回の取込から反映）'); learnMgrRefresh(); })
            .unlearnItem(s[1],s[2],name,planData.store_name,planData.department,userEmail,userSignature);
        };
        row.appendChild(ck); row.appendChild(sp); row.appendChild(btn); body.appendChild(row);
      });
    });
    if(!any) body.textContent='学習データはまだありません。';
  }
  function lmUpdateCount(){
    var n=document.querySelectorAll('#learnMgrBody .lm-ck:checked').length;
    var el=document.getElementById('lmSelCount'); if(el) el.textContent=n+'件選択';
  }
  function lmBulkUnlearn(){
    var items=[];
    document.querySelectorAll('#learnMgrBody .lm-ck:checked').forEach(function(c){
      items.push({scope:c.dataset.scope, kind:c.dataset.kind, name:c.dataset.name});
    });
    if(!items.length){ alert('解除する学習にチェックを入れてください。'); return; }
    if(!confirm(items.length+'件の学習をまとめて解除します。\n\n・'+items.slice(0,12).map(function(x){return x.name;}).join('\n・')+(items.length>12?'\n…ほか'+(items.length-12)+'件':'')+'\n\nよろしいですか？（次回の取込・計画作成から反映）')) return;
    gs().withSuccessHandler(function(res){ toast('✅ '+res.count+'件の学習を解除しました'); learnMgrRefresh(); })
      .unlearnItems(items,planData.store_name,planData.department,userEmail,userSignature);
  }

  // ---- 分類セル（select） ----
  function catTd(row,ri){
    var td=document.createElement('td');
    var sel=document.createElement('select'); sel.className='cat-sel';
    CATEGORIES.forEach(function(c){ var o=document.createElement('option'); o.value=c; o.text=c; if(c===row.category) o.selected=true; sel.appendChild(o); });
    sel.onchange=function(){ pushUndo(); row.category=sel.value; row.touched=true; renderWeek(); };
    td.appendChild(sel);
    return td;
  }

  // ---- 商品名セル（候補パネル付き） ----
  function nameTd(row,ri){
    var td=document.createElement('td');
    var ta=document.createElement('textarea'); ta.className='txt-in'; ta.rows=1; ta.value=row.name||'';
    ta.oninput=function(){
      if(!ta.isConnected) return; // 差し替え済みの古い入力欄からは書き込まない
      syncSizer(ta); // 打つたびに見えない写しを書き替える＝全部の行が見える高さ（第42版）
      row.name=ta.value; row.touched=true; // 人が名前を入れた印（販売の無い週でも消さない＝第41版）
      schedulePersist(); // 打った時点で未保存扱い（欄から出る前に離れても保存の対象になる）
      if(!composing) showSuggest(row,ri,ta);
    };
    ta.addEventListener('compositionstart',function(){ composing=true; });
    ta.addEventListener('compositionend',function(){ composing=false; showSuggest(row,ri,ta); });
    // ★フォーカスしただけでは候補パネルを開かない。
    //   以前は onfocus で開いていたため、商品名セルを「クリックしただけ」で 380x300px の
    //   パネルが下の行に覆いかぶさり、次に触れたセルへの1クリックが候補選択として吸われて
    //   商品名が無言で置き換わっていた（2026-09-09 PO の報告「計画数の編集中に粒あん/ミックスが消えた」）。
    //   候補は「名前を打っている＝置き換えたい時」だけ出す。
    ta.onblur=function(){ scheduleHideSuggest(); };
    ta.onchange=function(){ if(!ta.isConnected) return; setName(row, ta.value); schedulePersist(); };
    textCell(td, ta);
    return td;
  }
  var suggestHideTimer=null, suggestHover=false;
  function scheduleHideSuggest(){
    clearTimeout(suggestHideTimer);
    // タイマー発火時にもホバー中なら消さない（パネルに乗った後でblurが走っても閉じない）
    suggestHideTimer=setTimeout(function(){ if(!suggestHover) hideSuggest(); },200);
  }
  (function(){
    // 候補パネル上にマウスがある間は閉じない（スクロール・選択操作でtextareaの
    // フォーカスが外れても消えないようにする。2026-07-14 PO の報告
    // 「フィルタ内を探そうにも上下するだけでホバーが消える」対策）。
    var panel=document.getElementById('suggest');
    panel.addEventListener('mouseenter',function(){ suggestHover=true; clearTimeout(suggestHideTimer); });
    panel.addEventListener('mouseleave',function(){ suggestHover=false; scheduleHideSuggest(); });
  })();
  function showSuggest(row,ri,inputEl){
    clearTimeout(suggestHideTimer);
    var panel=document.getElementById('suggest');
    var q=String(row.name||'').trim();
    var master=planData.master_products||[];
    if(q.length<2||!master.length){ hideSuggest(); return; }
    var qn=normName(q);
    // 全マスタを走査してランク付け（前方一致→出現位置が早い順）。
    // 旧実装は名前順の先頭12件で打ち切っていたため、「カレー」で「スパイス薫る ロースカツカレー」等
    // 後方の商品が永遠に候補に出なかった（2026-07-14 PO の報告）。
    var scored=[];
    for(var i=0;i<master.length;i++){
      var m=master[i];
      var pos=m.name.indexOf(q);
      var npos=(qn && m._n)?m._n.indexOf(qn):-1;
      if(pos===-1 && npos===-1) continue;
      var best=(pos===-1)?npos:(npos===-1?pos:Math.min(pos,npos));
      // ランク: 0=完全一致 / 1=今の名前を含む（情報が増える） / 2=正規化でしか一致せず今より短い（情報が減る）
      // normName は「（）の中身と空白を落とす」ため、『十勝産のおはぎ（粒あん）』の候補に素の
      // 『十勝産のおはぎ』が出る。これを先頭に置くと、狙いのセルへの1クリックで粒あんが消える。
      var lossy=(pos===-1 && m.name.length<q.length);
      var rank=(m.name===q)?0:(lossy?2:1);
      scored.push({m:m, p:best, rank:rank, lossy:lossy});
    }
    if(!scored.length){ hideSuggest(); return; }
    scored.sort(function(a,b){ return a.rank-b.rank || a.p-b.p || (a.m.name<b.m.name?-1:(a.m.name>b.m.name?1:0)); });
    var hits=scored.slice(0,20);
    panel.innerHTML='';
    hits.forEach(function(x){
      var m=x.m;
      var it=document.createElement('div'); it.className='it'+(x.lossy?' it-lossy':'');
      it.innerHTML='<b></b><div class="meta"></div>';
      it.querySelector('b').textContent=m.name;
      it.querySelector('.meta').textContent=(x.lossy?'⚠ 今の名前より短くなります　':'')+'呼出 '+(m.call_no||'—')+'　'+(m.price||'');
      it.onmousedown=function(e){ e.preventDefault(); applySuggest(ri,m,q); };
      panel.appendChild(it);
    });
    // 診断用フッタ: 候補が少ない・番号が出ない時に「どのデータを見ているか」を画面で確認できる
    var foot=document.createElement('div');
    foot.style.cssText='padding:.3rem .6rem;font-size:.72rem;color:#94a3b8;border-top:1px solid #e2e8f0';
    foot.textContent='一致 '+scored.length+'件（上位'+hits.length+'件を表示）／ 候補マスタ全'+master.length+'件';
    panel.appendChild(foot);
    var r=((inputEl.closest&&inputEl.closest('td'))||inputEl).getBoundingClientRect(); // マスの下に出す（第43版: 欄は字の高さだけなので、マスの字を隠さない）
    panel.style.left=Math.min(r.left, window.innerWidth-400)+'px';
    panel.style.top=(r.bottom+2)+'px';
    panel.style.display='block';
    suggestTarget={ri:ri};
  }
  function hideSuggest(){ var p=document.getElementById('suggest'); p.style.display='none'; suggestTarget=null; suggestHover=false; }
  function applySuggest(ri,m,openedFor){
    // ★先に打ちかけの値（例: にぎり）を確定させてから置き換える。順番が逆だと、置き換えた直後に
    //   古い入力欄の確定が走り「にぎり盛合せ百合 → にぎり」と書き戻されていた（実ブラウザで再現）。
    commitActive();
    var row=planData.weeks[curWeek].rows[ri];
    // パネルを開いた時の行と別物になっていたら何もしない（行の増減・週切替での取り違え防止）。
    if(!row || (openedFor!==undefined && String(row.name||'').trim()!==openedFor)){ hideSuggest(); return; }
    var before=row.name;
    pushUndo();
    row.name=m.name; row.call_no=m.call_no; row.price=m.price;
    row.instore=false; row.outpack=false; row.touched=true;
    hideSuggest();
    rerenderRow(ri);
    // ★無言で書き換えない。誤クリックでも必ず気づけるようにする。
    if(before!==m.name) toast('商品名を「'+m.name+'」に置き換えました（元:「'+before+'」）　Ctrl+Z で戻せます');
  }

  // ---- 汎用セル（呼出・価格） ----
  function inputTd(val,cb){
    var e=document.createElement('td');
    var i=document.createElement('textarea'); i.className='txt-in'; i.rows=1; i.value=val||'';
    i.onchange=function(){ if(!i.isConnected) return; cb(i.value); };
    i.oninput=function(){ syncSizer(i); };
    textCell(e,i); return e;
  }

  // ===== 商品名・呼出・価格・コメントの欄の高さ（第42版）・字の位置（第43版）=====
  // 字の箱（.tbox）の中に、欄と同じ字の「見えない写し」（.tsz）を置いて高さを決め、欄（textarea）はその箱に重ねる。
  // 箱の位置は出力と同じ（第43版・CSS）＝商品名・価格／SKU・1行のコメントは上・呼出・結合したコメントは上下まん中。字の全部の行が見え・打つと写しを書き替えるだけ（高さを測る仕事を足さない）。
  // 字の外（マスの上下の余白）を押しても、その欄に入る（setupCellSelection）。
  function textCell(td, ta){
    var box=document.createElement('div'); box.className='tbox';
    var sz=document.createElement('div'); sz.className='tsz'; sz.setAttribute('aria-hidden','true');
    sz.textContent=ta.value+'​'; // 最後の改行の行も数える
    box.appendChild(sz); box.appendChild(ta);
    td.classList.add('tcell'); td.appendChild(box);
  }
  // マスの字の外を押したとき: その欄に入る（字より上を押したら頭・下なら終わりに字の位置を置く）
  function focusTextCell(td, clientY){
    var ta=td.querySelector('textarea.txt-in'); if(!ta) return false;
    ta.focus({preventScroll:true});
    var r=ta.getBoundingClientRect(), pos=(clientY<r.top)?0:ta.value.length;
    try{ ta.setSelectionRange(pos,pos); }catch(e){}
    return true;
  }
  function syncSizer(ta){ var sz=ta.previousSibling; if(sz && sz.className==='tsz') sz.textContent=ta.value+'​'; }

  // ---- 朝セル（縦型▲▼スピナー） ----
  // マスの3つの状態: 数（作る）／×（作らない＝クリック・▼・ダブルクリック・右クリックの「×にする」で入れる）／
  //   何も入っていない（灰色の「＋」・値は null＝消す操作で入る・第42版）。その日に数も◯も無くなれば、日ごと初期の「＋」に戻す。
  function lotCell(dd,type,row,ri,d,cls){
    var sep=(type==='evening')?' day-sep':'';
    var td=document.createElement('td'); td.className='lot'+sep;
    td.dataset.ri=ri; td.dataset.di=d;
    if(!dd.is_active){
      td.className='lot off'+sep; td.textContent='＋'; td.title='この日を有効化';
      td.onclick=function(){ pushUndo(); setDayActive(row,d,true); syncBoundary(ri,d); rerenderRow(ri); };
      return td;
    }
    if(dd[type].val===null){
      td.className='lot off'+sep; td.textContent='＋'; td.title='何も入っていません（クリックで製造数を入れる）';
      td.onclick=function(){ pushUndo(); dd[type].val=planData.scale_lot; dd[type].is_modified=true; syncBoundary(ri,d); rerenderRow(ri); };
      return td;
    }
    var v=parseInt(dd[type].val,10)||0;
    if(v<=0){
      td.className='lot off'+sep; td.textContent='×'; td.title='クリックで製造数を入れる';
      td.onclick=function(){ pushUndo(); dd[type].val=planData.scale_lot; dd[type].is_modified=true; syncBoundary(ri,d); rerenderRow(ri); };
      return td;
    }
    var wrap=document.createElement('div'); wrap.className='lotwrap';
    var up=document.createElement('button'); up.className='sp'; up.textContent='▲'; up.title='+1';
    var i=document.createElement('input'); i.type='text'; i.className='lot-in '+cls; i.value=v;
    i.title='数字入力可／ダブルクリックで×（作らない）／字を全部消すと「＋」（何も入っていない）';
    var dn=document.createElement('button'); dn.className='sp'; dn.textContent='▼'; dn.title='−1';
    up.onclick=function(){ pushUndo(); dd[type].val=(parseInt(dd[type].val,10)||0)+1; dd[type].is_modified=true; i.value=dd[type].val; syncBoundary(ri,d); };
    dn.onclick=function(){ pushUndo(); var nv=Math.max(0,(parseInt(dd[type].val,10)||0)-1); dd[type].val=nv; dd[type].is_modified=true; syncBoundary(ri,d); if(nv<=0){ rerenderRow(ri); } else i.value=nv; };
    i.onchange=function(){ if(!i.isConnected) return;
      if(String(i.value).trim()===''){ typedBlank(row,ri,d,'m'); return; } // 字を全部消した＝何も入っていない「＋」（× にしない）
      pushUndo();
      var nv=parseMorningText(i.value); // 貼り付けと同じ読み方
      dd[type].val=nv; dd[type].is_modified=true;
      syncBoundary(ri,d);
      if(nv<=0) rerenderRow(ri); else i.value=nv;
    };
    i.ondblclick=function(){ pushUndo(); dd[type].val=0; dd[type].is_modified=true; syncBoundary(ri,d); rerenderRow(ri); };
    wrap.appendChild(up); wrap.appendChild(i); wrap.appendChild(dn);
    td.appendChild(wrap);
    return td;
  }
  // 欄の字を全部消して確定した＝そのマスを「何も入っていない」に（その日に数も◯も残らなければ、日ごと「＋」に）
  function typedBlank(row,ri,d,k){
    var dd=row.days[d];
    pushUndo(); blankLot(dd,k); row.touched=true; settleDay(dd); syncBoundary(ri,d); rerenderRow(ri);
  }

  // ---- 追セル（クリックで◯×切替・数字入力可） ----
  function followCell(dd,row,ri,d){
    var td=document.createElement('td'); td.className='lot';
    td.dataset.ri=ri; td.dataset.di=d;
    if(!dd.is_active){ td.className='lot off'; td.textContent=''; return td; }
    var i=document.createElement('input'); i.type='text';
    function disp(){
      var f=dd.follow;
      td.classList.toggle('off', f===null); // 何も入っていない＝灰色（初期の「＋」の日と同じ見た目）
      if(f===null){ i.value=''; i.className='lot-in f-in is-off'; }
      else if(typeof f==='number'&&f>0){ i.value=f; i.className='lot-in f-in'; }
      else if(f==='◯'||f==='○'){ i.value='◯'; i.className='lot-in f-in is-sym'; }
      else { i.value='×'; i.className='lot-in f-in is-off is-sym'; }
    }
    disp();
    i.title='クリックで◯×切替／数字も入力可（追加製造数）';
    i.onclick=function(){
      var f=dd.follow;
      if(typeof f==='number'&&f>0){ i.select(); return; } // 数字は編集優先
      pushUndo();
      dd.follow=(f==='◯'||f==='○')?'×':'◯'; dd.follow_modified=true; // 人が追を切り替えた印
      syncBoundary(ri,d);
      disp();
    };
    i.onchange=function(){ if(!i.isConnected) return;
      if(String(i.value).trim()===''){ typedBlank(row,ri,d,'f'); return; }
      pushUndo();
      dd.follow=parseFollowText(i.value); dd.follow_modified=true; // 貼り付けと同じ読み方
      syncBoundary(ri,d);
      disp();
    };
    td.appendChild(i);
    return td;
  }

  // ---- 夕セル（追と同じ◯×クリック切替＋数字。数値時は▲▼スピナー） ----
  function eveningCell(dd,row,ri,d){
    var sep=' day-sep';
    var td=document.createElement('td');
    td.dataset.ri=ri; td.dataset.di=d;
    if(!dd.is_active){
      td.className='lot off'+sep; td.textContent='＋'; td.title='この日を有効化';
      td.onclick=function(){ pushUndo(); setDayActive(row,d,true); syncBoundary(ri,d); rerenderRow(ri); };
      return td;
    }
    var v=dd.evening.val;
    if(v===null){
      td.className='lot off'+sep; td.textContent='＋'; td.title='何も入っていません（クリックで製造数を入れる）';
      td.onclick=function(){ pushUndo(); dd.evening.val=planData.scale_lot; dd.evening.is_modified=true; syncBoundary(ri,d); rerenderRow(ri); };
      return td;
    }
    var isMaru=(v==='◯'||v==='○');
    var n=isMaru?0:(parseInt(v,10)||0);
    if(isMaru || n<=0){
      // 追と同じトグル型: クリックで◯↔×、数字タイプで数値化
      td.className='lot'+sep;
      var i=document.createElement('input'); i.type='text';
      i.className='lot-in e-in is-sym'+(isMaru?'':' is-off');
      i.value=isMaru?'◯':'×';
      i.title='クリックで◯×切替／数字も入力可（夕方製造数）';
      i.onclick=function(){
        pushUndo();
        if(dd.evening.val==='◯'||dd.evening.val==='○'){ dd.evening.val=0; i.value='×'; i.className='lot-in e-in is-off is-sym'; }
        else { dd.evening.val='◯'; i.value='◯'; i.className='lot-in e-in is-sym'; }
        dd.evening.is_modified=true;
        syncBoundary(ri,d);
      };
      i.onchange=function(){ if(!i.isConnected) return;
        if(String(i.value).trim()===''){ typedBlank(row,ri,d,'e'); return; }
        pushUndo();
        dd.evening.val=parseEveningText(i.value); // 貼り付けと同じ読み方
        dd.evening.is_modified=true;
        syncBoundary(ri,d);
        rerenderRow(ri);
      };
      td.appendChild(i);
      return td;
    }
    // 数値: ▲▼スピナー（ダブルクリックで×）
    td.className='lot'+sep;
    var wrap=document.createElement('div'); wrap.className='lotwrap';
    var up=document.createElement('button'); up.className='sp'; up.textContent='▲'; up.title='+1';
    var inp=document.createElement('input'); inp.type='text'; inp.className='lot-in e-in'; inp.value=n;
    inp.title='数字入力可／ダブルクリックで×（作らない）／◯入力可／字を全部消すと「＋」（何も入っていない）';
    var dn=document.createElement('button'); dn.className='sp'; dn.textContent='▼'; dn.title='−1';
    up.onclick=function(){ pushUndo(); dd.evening.val=(parseInt(dd.evening.val,10)||0)+1; dd.evening.is_modified=true; inp.value=dd.evening.val; syncBoundary(ri,d); };
    dn.onclick=function(){ pushUndo(); var nv=Math.max(0,(parseInt(dd.evening.val,10)||0)-1); dd.evening.val=nv; dd.evening.is_modified=true; syncBoundary(ri,d); if(nv<=0) rerenderRow(ri); else inp.value=nv; };
    inp.onchange=function(){ if(!inp.isConnected) return;
      if(String(inp.value).trim()===''){ typedBlank(row,ri,d,'e'); return; }
      pushUndo();
      dd.evening.val=parseEveningText(inp.value); // 貼り付けと同じ読み方
      if(typeof dd.evening.val==='number' && dd.evening.val>0) inp.value=dd.evening.val;
      dd.evening.is_modified=true;
      syncBoundary(ri,d);
      if(typeof dd.evening.val!=='number'||dd.evening.val<=0) rerenderRow(ri);
    };
    inp.ondblclick=function(){ pushUndo(); dd.evening.val=0; dd.evening.is_modified=true; syncBoundary(ri,d); rerenderRow(ri); };
    wrap.appendChild(up); wrap.appendChild(inp); wrap.appendChild(dn);
    td.appendChild(wrap);
    return td;
  }

  // ===== 表の範囲選択・コピー・切り取り・貼り付け・消す（Excel と同じ動き・第41版／日の3マスを1つ・消すと「＋」・第42版） =====
  // 範囲を選ぶ（クリック・ドラッグ・Shift＋クリック・Shift＋矢印・Ctrl＋クリックで足す）。日の列は「朝・追・夕」の3マスで1つ（選ぶと3マスにそろう）。
  // Ctrl+C／Ctrl+X → 貼る先を選んで Ctrl+V。貼る先は日の頭（朝）にそろう。Excel の表は3列で1日。
  // 1つの値＝選んだ所のうち、押したマスと同じ欄（朝・追・夕・商品名…）だけに入る（朝の数が追・夕に入らない）。
  // ブロック＝選んだ範囲がその倍数なら繰り返す（列は日の切れ目がそろうときだけ）・そうでなければ1回。分類の列（読むだけ）・表の外は飛ばす。
  // 消す（Delete・Backspace・切り取り・空を貼る・欄の字を全部消す）＝何も入っていない「＋」。その日に数も◯も残らなければ、日ごと初期の「＋」（売らない日）に。
  // 1回の Ctrl+Z で戻り、自動保存に乗る。値の読み方・書き方は、マスに打つのと同じ（parse*Text・set*）。
  // 列の番号 gc: 0=分類 1=商品名 2=呼出 3=価格 4+日×3+(0=朝 1=追 2=夕) 最後=コメント（操作の列は選ばない）
  var GC_CAT=0, GC_NAME=1, GC_CALL=2, GC_PRICE=3, GC_DAY0=4;
  function gcOfLot(d,s){ return GC_DAY0+d*3+s; }
  function gcComment(wk){ return GC_DAY0+wk.dates.length*3; }
  function gcKind(gc,wk){
    if(gc===GC_CAT) return 'cat'; if(gc===GC_NAME) return 'name'; if(gc===GC_CALL) return 'call'; if(gc===GC_PRICE) return 'price';
    if(gc===gcComment(wk)) return 'comment';
    return ['m','f','e'][(gc-GC_DAY0)%3];
  }
  function isTextKind(k){ return k==='name'||k==='call'||k==='price'||k==='comment'; }
  // 選ぶ単位: 日の列は3マス（朝の列〜夕の列）、ほかは1マス
  function unitL(gc,wk){ return (gc>=GC_DAY0 && gc<gcComment(wk)) ? GC_DAY0+Math.floor((gc-GC_DAY0)/3)*3 : gc; }
  function unitR(gc,wk){ return (gc>=GC_DAY0 && gc<gcComment(wk)) ? unitL(gc,wk)+2 : gc; }
  var selAnchor=null, selEnd=null, selSet=new Set(), clip=null, clipSrcSet=new Set(), clipWeek=-1;
  var dragStart=null, dragSelecting=false, suppressNextClick=false, suppressPending=false;
  function selKey(ri,gc){ return ri+'_'+gc; }
  function cellOfElement(el){
    var td=(el&&el.closest)?el.closest('#tbody td[data-gc]'):null;
    if(!td) return null;
    return {ri:parseInt(td.dataset.ri,10), gc:parseInt(td.dataset.gc,10)};
  }
  function isTextField(el){ return !!el && (el.tagName==='TEXTAREA' || (el.tagName==='INPUT' && el.type==='text')); }
  function editorShown(){ var e=document.getElementById('editor'); return !!(planData && e && e.classList.contains('show')); }
  function blurGridField(){ var a=document.activeElement; if(isTextField(a)&&cellOfElement(a)) a.blur(); }
  function curWk(){ return planData.weeks[curWeek]; }
  function setRectSelection(a,b){
    var wk=curWk(); selSet.clear();
    var r1=Math.min(a.ri,b.ri), r2=Math.max(a.ri,b.ri), c1=unitL(Math.min(a.gc,b.gc),wk), c2=unitR(Math.max(a.gc,b.gc),wk);
    for(var r=r1;r<=r2;r++) for(var c=c1;c<=c2;c++) selSet.add(selKey(r,c));
  }
  function selectOne(c){
    var wk=curWk(); selAnchor=c; selEnd=c; selSet.clear();
    for(var g=unitL(c.gc,wk); g<=unitR(c.gc,wk); g++) selSet.add(selKey(c.ri,g));
  }
  function selUnits(){ var wk=curWk(), n=0; selSet.forEach(function(k){ var c=+k.split('_')[1]; if(unitL(c,wk)===c) n++; }); return n; }
  function refreshSelHighlight(){
    var tb=document.getElementById('tbody'); if(!tb) return;
    tb.classList.toggle('sel-multi', selUnits()>1);
    var tds=tb.querySelectorAll('td[data-gc]'), showClip=(clipWeek===curWeek);
    for(var i=0;i<tds.length;i++){
      var td=tds[i], r=+td.dataset.ri, c=+td.dataset.gc, k=r+'_'+c, on=selSet.has(k);
      td.classList.toggle('sel-on', on);
      // 外側だけ枠を描く（範囲が1つの枠に見える）
      td.classList.toggle('sel-t', on && !selSet.has((r-1)+'_'+c));
      td.classList.toggle('sel-b', on && !selSet.has((r+1)+'_'+c));
      td.classList.toggle('sel-l', on && !selSet.has(r+'_'+(c-1)));
      td.classList.toggle('sel-r', on && !selSet.has(r+'_'+(c+1)));
      td.classList.toggle('copy-src', showClip && clipSrcSet.has(k));
    }
  }
  // 選んだマスの外枠（rect＝四角に全部選んでいるか）
  function selBounds(set){
    var r1=1e9,r2=-1,c1=1e9,c2=-1;
    set.forEach(function(k){ var p=k.split('_'), r=+p[0], c=+p[1]; if(r<r1)r1=r; if(r>r2)r2=r; if(c<c1)c1=c; if(c>c2)c2=c; });
    if(r2<0) return null;
    return {r1:r1,r2:r2,c1:c1,c2:c2, rect:(r2-r1+1)*(c2-c1+1)===set.size};
  }
  // マスの字（画面に見えている形。売らない日・何も入っていない＝空・作らない＝×）
  function cellText(row,gc,wk){
    var k=gcKind(gc,wk);
    if(k==='cat') return row.category||'';
    if(k==='name') return row.name||'';
    if(k==='call') return row.call_no||'';
    if(k==='price') return row.price||'';
    if(k==='comment') return row.comment||'';
    var dd=row.days[Math.floor((gc-GC_DAY0)/3)];
    if(!dd||!dd.is_active) return '';
    if(k==='m'){ if(dd.morning.val===null) return ''; var m=parseInt(dd.morning.val,10)||0; return m>0?String(m):'×'; }
    if(k==='f'){ var f=dd.follow; if(f===null) return ''; if(typeof f==='number'&&f>0) return String(f); return (f==='◯'||f==='○')?'◯':'×'; }
    var e=dd.evening.val; if(e===null) return ''; if(e==='◯'||e==='○') return '◯'; var n=parseInt(e,10)||0; return n>0?String(n):'×';
  }
  // タブ区切りの字（Excel と同じ形: マスはタブ・行は改行・最後にも改行。タブ・改行・" を含むマスは "…" で囲む）
  function tsvCell(s){ s=String(s==null?'':s); return /[\t\r\n"]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s; }
  function parseTSV(text){
    var rows=[], row=[], cur='', i=0, q=false, t=String(text||'');
    while(i<t.length){
      var ch=t[i];
      if(q){ if(ch==='"'){ if(t[i+1]==='"'){ cur+='"'; i+=2; continue; } q=false; i++; continue; } cur+=ch; i++; continue; }
      if(ch==='"' && cur===''){ q=true; i++; continue; }
      if(ch==='\t'){ row.push(cur); cur=''; i++; continue; }
      if(ch==='\r'||ch==='\n'){ row.push(cur); rows.push(row); row=[]; cur=''; if(ch==='\r'&&t[i+1]==='\n') i++; i++; continue; }
      cur+=ch; i++;
    }
    if(cur!==''||row.length){ row.push(cur); rows.push(row); } // 最後の改行は行を作らない
    return rows;
  }
  function eol(s){ return String(s||'').replace(/\r\n/g,'\n'); }
  function buildClip(){
    var wk=curWk(), b=selBounds(selSet); if(!b) return null;
    var cells=[], lines=[];
    for(var r=b.r1;r<=b.r2;r++){
      var row=wk.rows[r], cr=[], tx=[];
      for(var c=b.c1;c<=b.c2;c++){
        var inSel=selSet.has(selKey(r,c)), s=(inSel&&row)?cellText(row,c,wk):'';
        cr.push({v:s, skip:!inSel}); tx.push(tsvCell(s));
      }
      cells.push(cr); lines.push(tx.join('\t'));
    }
    return {cells:cells, text:lines.join('\r\n')+'\r\n', rows:b.r2-b.r1+1, cols:b.c2-b.c1+1};
  }
  function setClip(c, quiet){
    clip=c; clipSrcSet=new Set(selSet); clipWeek=curWeek; refreshSelHighlight();
    if(!quiet) toast('📋 '+c.rows+'行×'+c.cols+'列をコピーしました（貼る先を選んで Ctrl+V）');
  }
  // Ctrl+C: 選んだマスをタブ区切りの字でクリップボードへ（Excel にも貼れる）。字の一部を選んでいるときは、ふつうのコピー
  function onGridCopy(ev){
    if(!editorShown()||!selSet.size) return;
    var ae=document.activeElement;
    if(isTextField(ae) && !cellOfElement(ae)) return;
    if(isTextField(ae) && ae.selectionStart!==ae.selectionEnd) return;
    var c=buildClip(); if(!c) return;
    ev.preventDefault();
    if(ev.clipboardData) ev.clipboardData.setData('text/plain', c.text);
    setClip(c);
  }
  // Ctrl+X: コピーしてから消す（何も入っていない「＋」に戻す）。字の一部を選んでいるときは、ふつうの切り取り
  function onGridCut(ev){
    if(!editorShown()||!selSet.size) return;
    var ae=document.activeElement;
    if(isTextField(ae) && !cellOfElement(ae)) return;
    if(isTextField(ae) && ae.selectionStart!==ae.selectionEnd) return;
    var c=buildClip(); if(!c) return;
    ev.preventDefault();
    if(ev.clipboardData) ev.clipboardData.setData('text/plain', c.text);
    cutCells(c);
  }
  function cutCells(c){
    setClip(c, true); blurGridField();
    var n=clearSelectedToBlank(true);
    toast('✂ '+c.rows+'行×'+c.cols+'列を切り取りました'+(n?'（'+n+'マスを「＋」に）':'')+'。貼る先を選んで Ctrl+V　Ctrl+Z で戻せます');
  }
  // Ctrl+V: クリップボードの表を、選んだ範囲へ（日の頭にそろえる・Excel と同じ広げ方・繰り返し方）
  function onGridPaste(ev){
    if(!editorShown()) return;
    var ae=document.activeElement, fc=cellOfElement(ae), inField=isTextField(ae);
    if(inField && !fc) return;                              // 表の外の入力欄＝ふつうの貼り付け
    var text=(ev.clipboardData&&ev.clipboardData.getData('text/plain'))||'';
    if(!text) return;
    if(text.length>200000){ ev.preventDefault(); toast('貼る字が大きすぎます（20万字まで）。分けて貼ってください'); return; } // 画面が固まらないように
    var wk=curWk();
    var own=!!(clip && eol(text)===eol(clip.text));         // この画面でコピーした物
    var cellish=/[\t\r\n]/.test(text);                      // マスの写し（Excel は1マスでも最後に改行が付く）
    if(inField && isTextKind(gcKind(fc.gc,wk)) && !cellish){
      if(ae.selectionStart!==ae.selectionEnd) return;       // 名前などの欄で、選んだ字を置き換える＝ふつう
      if(!own && selSet.size<=1) return;                    // ほかから写したふつうの字を、名前などの欄へ挿む＝ふつう
    }
    var mat=own ? clip.cells : parseTSV(text).map(function(r){ return r.map(function(v){ return {v:v, skip:false}; }); });
    if(!mat.length) return;
    var target=selSet.size ? selSet : (fc ? new Set([selKey(fc.ri,fc.gc)]) : null);
    if(!target||!target.size) return;
    ev.preventDefault();
    pasteMatrix(mat, target, fc||selAnchor);
  }
  // 貼る範囲の決め方:
  //  1つの値 → 選んだマスのうち、押したマス（active）と同じ欄だけ。
  //  ブロック → 選んだ範囲の左上（日の列なら、その日の朝）から。行・列のそれぞれで、選んだ数がブロックの倍数なら繰り返して埋める
  //             （列は、繰り返しの切れ目が日の切れ目にそろうときだけ）。そうでなければブロックの大きさで1回。
  //  選んだマスが四角でない（Ctrl＋クリック）ときは、今のマスの日の朝から1回。
  function tilesAlign(c0,C,tc,wk){ for(var s=c0+C; s<c0+tc; s+=C){ if(unitL(s,wk)!==s) return false; } return true; }
  function pasteMatrix(mat, target, active){
    var wk=curWk(), R=mat.length, C=0, i, j, ops=[];
    mat.forEach(function(r){ if(r.length>C) C=r.length; });
    if(!R||!C||!target||!target.size) return;
    var b=selBounds(target), maxR=wk.rows.length-1, maxC=gcComment(wk);
    var act=active||selAnchor||{ri:b.r1, gc:b.c1};
    if(R===1&&C===1){
      var want=gcKind(act.gc,wk);
      target.forEach(function(k){ var p=k.split('_'), r=+p[0], c=+p[1]; if(gcKind(c,wk)===want) ops.push({r:r, c:c, cell:mat[0][0]}); });
    } else {
      var r0, c0, outR=R, outC=C;
      if(b.rect){
        r0=b.r1; c0=unitL(b.c1,wk);
        var tr=b.r2-b.r1+1, tc=b.c2-c0+1;
        if(tr%R===0) outR=tr;
        if(tc%C===0 && tilesAlign(c0,C,tc,wk)) outC=tc;
      } else { r0=act.ri; c0=unitL(act.gc,wk); }
      for(i=0;i<outR;i++) for(j=0;j<outC;j++) ops.push({r:r0+i, c:c0+j, cell:mat[i%R][j%C]||{v:'',skip:false}});
    }
    var skipped=0;
    ops=ops.filter(function(o){
      if(o.cell.skip) return false;                                     // コピーで選んでいなかったマス
      if(o.r<0||o.c<0||o.r>maxR||o.c>maxC){ skipped++; return false; } // 表の外（行は足さない）
      if(gcKind(o.c,wk)==='cat'){ skipped++; return false; }            // 読むだけの列（分類）
      return true;
    });
    if(!ops.length){ toast('貼れるマスがありません（分類の列・表の外には貼りません）'); return; }
    pushUndo();                                                          // 1回の Ctrl+Z で戻す・自動保存の予約
    var days={}, blanked={};
    ops.forEach(function(o){
      var k=gcKind(o.c,wk), blank=String(o.cell.v==null?'':o.cell.v).trim()==='';
      if(writeCell(wk,o.r,o.c,o.cell.v) && (k==='m'||k==='f'||k==='e')){ var dk=o.r+'_'+Math.floor((o.c-GC_DAY0)/3); days[dk]=true; if(blank) blanked[dk]=true; }
    });
    finishDays(wk, days, blanked);
    selSet.clear(); ops.forEach(function(o){ selSet.add(selKey(o.r,o.c)); }); // 貼った範囲を選んだ状態に（Excel と同じ）
    selAnchor={ri:ops[0].r, gc:ops[0].c}; selEnd={ri:ops[ops.length-1].r, gc:ops[ops.length-1].c};
    renderWeek();
    toast('📥 '+ops.length+'マスに貼りました'+(skipped?'（分類の列・表の外の '+skipped+'マスは飛ばしました）':'')+'　Ctrl+Z で戻せます');
  }
  // 1マスへ書く（打つのと同じ書き方）。空＝消す（何も入っていない「＋」）。売らない日に数・◯を貼ると売る日にする（ほかの2マスは何も入っていない）。× は売らない日のまま
  function writeCell(wk, ri, gc, text){
    var row=wk.rows[ri]; if(!row) return false;
    var k=gcKind(gc,wk); text=String(text==null?'':text);
    if(k==='cat') return false;
    if(text.trim()==='') return clearCell(wk, ri, gc);
    if(k==='name'){ setName(row,text); return true; }
    if(k==='call'){ setCallNo(row,text); return true; }
    if(k==='price'){ setPrice(row,text); return true; }
    if(k==='comment'){ setCommentAt(ri,text); return true; }
    var dd=row.days[Math.floor((gc-GC_DAY0)/3)]; if(!dd) return false;
    var v=(k==='m')?parseMorningText(text):(k==='f')?parseFollowText(text):parseEveningText(text);
    var on=(typeof v==='number'&&v>0)||v==='◯';
    if(!dd.is_active){
      if(!on) return false;
      dd.is_active=true; dd.morning={val:null,is_modified:true,formula:''}; dd.follow=null; dd.evening={val:null,is_modified:true,formula:''};
    }
    if(k==='m'){ dd.morning.val=v; dd.morning.is_modified=true; }
    else if(k==='f'){ dd.follow=v; dd.follow_modified=true; }
    else { dd.evening.val=v; dd.evening.is_modified=true; }
    row.touched=true;
    return true;
  }
  // 1マスを消す（何も入っていない状態に）。変えたら true。日のマスは null＝灰色の「＋」
  function clearCell(wk, ri, gc){
    var row=wk.rows[ri]; if(!row) return false;
    var k=gcKind(gc,wk);
    if(k==='cat') return false;
    if(k==='name'){ if(!row.name) return false; setName(row,''); return true; }
    if(k==='call'){ if(!row.call_no) return false; setCallNo(row,''); return true; }
    if(k==='price'){ if(!row.price) return false; setPrice(row,''); return true; }
    if(k==='comment'){ if(!row.comment) return false; setCommentAt(ri,''); return true; }
    var dd=row.days[Math.floor((gc-GC_DAY0)/3)]; if(!dd||!dd.is_active) return false;
    if(!blankLot(dd,k)) return false;
    row.touched=true;
    return true;
  }
  function canClear(wk, ri, gc){
    var row=wk.rows[ri]; if(!row) return false;
    var k=gcKind(gc,wk);
    if(k==='cat') return false;
    if(k==='name') return !!row.name; if(k==='call') return !!row.call_no; if(k==='price') return !!row.price; if(k==='comment') return !!row.comment;
    var dd=row.days[Math.floor((gc-GC_DAY0)/3)]; if(!dd||!dd.is_active) return false;
    return k==='m' ? dd.morning.val!==null : k==='f' ? dd.follow!==null : dd.evening.val!==null;
  }
  // 日の1マスを「何も入っていない」（null）に。もう空なら false
  function blankLot(dd,k){
    if(k==='m'){ if(dd.morning&&dd.morning.val===null) return false; dd.morning={val:null,is_modified:true,formula:''}; }
    else if(k==='f'){ if(dd.follow===null) return false; dd.follow=null; dd.follow_modified=true; }
    else { if(dd.evening&&dd.evening.val===null) return false; dd.evening={val:null,is_modified:true,formula:''}; }
    return true;
  }
  function lotOn(v){ return v==='◯'||v==='○'||parseInt(v,10)>0; }
  // その日に数も◯も残っていなければ、日ごと初期の「＋」（売らない日）に戻す（人が消した印 is_modified は残す＝作り直しや前月の写しで戻さない）
  function settleDay(dd){
    if(!dd||!dd.is_active) return false;
    if(lotOn(dd.morning&&dd.morning.val)||lotOn(dd.follow)||lotOn(dd.evening&&dd.evening.val)) return false;
    dd.is_active=false; dd.morning={val:0,is_modified:true,formula:''}; dd.follow=''; dd.follow_modified=true; dd.evening={val:0,is_modified:true,formula:''};
    return true;
  }
  // 触った日の後片付け: 消した日は、数も◯も残らなければ「＋」に戻す・週の境目の同じ日（隣の週）にも写す
  function finishDays(wk, days, blanked){
    Object.keys(days).forEach(function(k){ var p=k.split('_'), r=+p[0], d=+p[1]; if(blanked&&blanked[k]) settleDay(wk.rows[r]&&wk.rows[r].days[d]); syncBoundary(r,d); });
  }
  // 値の読み方（打つのと貼るのは同じ）
  function parseMorningText(t){ t=String(t==null?'':t).trim(); if(/[×xX]/.test(t)) return 0; return parseInt(t.replace(/[^0-9０-９]/g,'').normalize('NFKC'),10)||0; }
  function parseFollowText(t){ t=String(t==null?'':t).trim().normalize('NFKC'); var n=t.match(/\d+/); if(n&&parseInt(n[0],10)>0) return parseInt(n[0],10); if(/[◯○oO〇]/.test(t)) return '◯'; return '×'; }
  function parseEveningText(t){ t=String(t==null?'':t).trim().normalize('NFKC'); var n=t.match(/\d+/); if(n&&parseInt(n[0],10)>0) return parseInt(n[0],10); if(/[◯○oO〇]/.test(t)) return '◯'; return 0; }
  // 値の書き方（打つのと貼るのは同じ）。touched＝人が直した印（販売の無い週でも行を消さない）
  function setName(row,v){ row.name=v; row.touched=true; }
  function setCallNo(row,v){ row.call_no=v; row.outpack=false; row.touched=true; saveCorrection(row); } // 店内製造品の印（instore）は残す＝呼出を消しても、人が ⇄ で戻した色のまま（第46版）
  function setPrice(row,v){ row.price=v; row.touched=true; saveCorrection(row); }
  function setCommentAt(ri,v){
    var rows=planData.weeks[curWeek].rows, map=computeCommentSpans(rows), a=ri;
    while(a>0 && map[a] && !map[a].render) a--;          // 結合しているときは、その先頭の行から
    var span=(map[a]&&map[a].span)||1;
    for(var k=a;k<a+span && k<rows.length;k++){ rows[k].comment=v; rows[k].touched=true; }
  }
  // Delete・Backspace・右クリックの「消す」・切り取り: 選んだマスを、何も入っていない「＋」に（1回の Ctrl+Z で戻る）。消したマスの数を返す
  function clearSelectedToBlank(quiet){
    var wk=curWk(), list=[];
    selSet.forEach(function(key){ var p=key.split('_'), r=+p[0], c=+p[1]; if(canClear(wk,r,c)) list.push({r:r,c:c}); });
    if(!list.length){ if(!quiet) toast('消すマスがありません（もう何も入っていません）'); return 0; }
    pushUndo();
    var days={}, n=0;
    list.forEach(function(o){ var k=gcKind(o.c,wk); if(clearCell(wk,o.r,o.c)){ n++; if(k==='m'||k==='f'||k==='e') days[o.r+'_'+Math.floor((o.c-GC_DAY0)/3)]=true; } });
    finishDays(wk, days, days);
    renderWeek();
    if(!quiet) toast('🗑 '+n+'マスを消しました（何も入っていない「＋」）　Ctrl+Z で戻せます');
    return n;
  }
  // 右クリックの「×にする」: 選んだ数のマス（売る日だけ）を×（作らない）に
  function clearSelectedCells(){
    var wk=curWk(), hit=[];
    selSet.forEach(function(key){
      var p=key.split('_'), r=+p[0], c=+p[1], k=gcKind(c,wk);
      if(k!=='m'&&k!=='f'&&k!=='e') return;
      var row=wk.rows[r], dd=row&&row.days[Math.floor((c-GC_DAY0)/3)];
      if(dd&&dd.is_active) hit.push({r:r,c:c,k:k,dd:dd,row:row});
    });
    if(!hit.length) return;
    pushUndo();
    var days={};
    hit.forEach(function(h){
      if(h.k==='m'){ h.dd.morning.val=0; h.dd.morning.is_modified=true; }
      else if(h.k==='f'){ h.dd.follow='×'; h.dd.follow_modified=true; }
      else { h.dd.evening.val=0; h.dd.evening.is_modified=true; }
      h.row.touched=true; days[h.r+'_'+Math.floor((h.c-GC_DAY0)/3)]=true;
    });
    finishDays(wk, days, null);
    renderWeek();
  }
  // 選択解除（Esc/メニュー）: 青の選択・緑のコピー元・この画面のコピーを消す
  function clearSelection(){ selSet.clear(); clipSrcSet.clear(); clip=null; clipWeek=-1; selAnchor=null; selEnd=null; refreshSelHighlight(); }
  function menuCopy(){
    var ok=false; try{ ok=document.execCommand('copy'); }catch(e){}
    if(!ok||clipWeek!==curWeek){ var c=buildClip(); if(c) setClip(c); } // ブラウザが許さないときも、この画面の中では貼れる
  }
  function menuCut(){
    var c=buildClip(); if(!c) return;
    try{ var ta=document.createElement('textarea'); ta.value=c.text; ta.setAttribute('readonly',''); ta.style.position='fixed'; ta.style.opacity='0'; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); document.body.removeChild(ta); }catch(e){} // 外（Excel）にも貼れるように
    cutCells(c);
  }

  function showCellMenu(x,y,cell){
    var m=document.getElementById('cellMenu'); m.innerHTML='';
    function item(txt,fn,disabled){
      var d=document.createElement('div');
      d.className='cm-item'+(disabled?' dis':''); d.textContent=txt;
      if(!disabled) d.onclick=function(ev){ ev.stopPropagation(); hideCellMenu(); fn(); };
      m.appendChild(d);
    }
    item('📋 コピー（'+selSet.size+'マス）　Ctrl+C', menuCopy, !selSet.size);
    item('✂ 切り取り　Ctrl+X', menuCut, !selSet.size);
    item('📥 貼り付け　Ctrl+V', function(){ pasteMatrix(clip.cells, selSet.size?selSet:new Set([selKey(cell.ri,cell.gc)]), cell); }, !clip);
    item('🗑 消す（何も入っていない「＋」に戻す）　Delete', function(){ clearSelectedToBlank(); }, !selSet.size);
    item('✖ 選んだ数のマスを「×」（作らない）にする', clearSelectedCells, !selSet.size);
    item('選択解除　Esc', clearSelection, false);
    m.style.left=Math.min(x, window.innerWidth-260)+'px';
    m.style.top=Math.min(y, window.innerHeight-230)+'px';
    m.style.display='block';
  }
  function hideCellMenu(){ document.getElementById('cellMenu').style.display='none'; }

  // キー: Delete・Backspace＝選んだマスを消す（欄の中で字を打っているときは、ふつうに字を消す）／
  //   Shift＋矢印＝範囲を広げる・縮める（日の列は3マスずつ）。名前などの欄の左右は、字の端に来るまでは字を選ぶ（ふつう）
  function onGridKeydown(ev){
    if(!editorShown()) return;
    var ae=document.activeElement, inField=isTextField(ae), fc=cellOfElement(ae);
    if(ev.key==='Escape'){ hideCellMenu(); closeDd(); if(!inField) clearSelection(); return; }
    if((ev.key==='Delete'||ev.key==='Backspace') && !ev.ctrlKey && !ev.altKey && !ev.metaKey && !ev.shiftKey){
      if(inField || !selSet.size) return;                                                   // 欄の中＝字を消す（打つのと同じ）
      if(ae && ae!==document.body && !(ae.closest && ae.closest('#tbody'))) return;         // 表の外（釦・入力・メニュー）にいるとき
      if(ae && ae.tagName==='SELECT') return;                                               // 分類の選び
      if(document.getElementById('overlay').classList.contains('show')) return;
      ev.preventDefault(); clearSelectedToBlank(); return;
    }
    if(!ev.shiftKey||ev.ctrlKey||ev.altKey||ev.metaKey) return;
    var dir={ArrowUp:[-1,0],ArrowDown:[1,0],ArrowLeft:[0,-1],ArrowRight:[0,1]}[ev.key]; if(!dir) return;
    var wk=curWk();
    if(inField){
      if(!fc) return;
      if(isTextKind(gcKind(fc.gc,wk)) && dir[1]!==0){
        var len=String(ae.value||'').length;
        if(dir[1]<0 ? ae.selectionStart>0 : ae.selectionEnd<len) return;
      }
    } else if(!selAnchor) return;
    ev.preventDefault();
    if(fc && (!selAnchor || !selSet.has(selKey(fc.ri,fc.gc)))){ selAnchor=fc; selEnd=fc; }
    var e=selEnd||selAnchor;
    var nr=Math.max(0,Math.min(wk.rows.length-1, e.ri+dir[0])), nc=e.gc;
    if(dir[1]>0) nc=Math.min(gcComment(wk), unitR(e.gc,wk)+1);       // 日の列は、隣の日へ（3マスずつ）
    else if(dir[1]<0) nc=Math.max(0, unitL(e.gc,wk)-1);
    selEnd={ri:nr,gc:nc}; setRectSelection(selAnchor, selEnd);
    blurGridField(); refreshSelHighlight();
    var td=document.querySelector('#tbody td[data-ri="'+nr+'"][data-gc="'+nc+'"]');
    if(td&&td.scrollIntoView) td.scrollIntoView({block:'nearest',inline:'nearest'});
  }

  function setupCellSelection(){
    var tb=document.getElementById('tbody');
    // クリック＝そのマス（日の列は3マス）／ドラッグ＝範囲／Shift＋クリック＝今のマスから範囲／Ctrl＋クリック＝足す・外す
    tb.addEventListener('mousedown', function(ev){
      if(ev.button!==0) return;
      var c=cellOfElement(ev.target); if(!c) return;
      if(ev.shiftKey){
        ev.preventDefault(); ev.stopPropagation(); suppressPending=true;
        var a=selAnchor||cellOfElement(document.activeElement)||c;
        selAnchor=a; selEnd=c; setRectSelection(a,c); blurGridField(); refreshSelHighlight(); return;
      }
      if(ev.ctrlKey||ev.metaKey){
        ev.preventDefault(); ev.stopPropagation(); suppressPending=true;
        var wk=curWk(), had=selSet.has(selKey(c.ri,c.gc));
        for(var g=unitL(c.gc,wk); g<=unitR(c.gc,wk); g++){ var k=selKey(c.ri,g); if(had) selSet.delete(k); else selSet.add(k); }
        selAnchor=c; selEnd=c; blurGridField(); refreshSelHighlight(); return;
      }
      selectOne(c); refreshSelHighlight();
      dragStart=c; dragSelecting=false;
      // 商品名・呼出・価格・コメントのマスは、字の外（上下の余白）を押しても欄に入る＝押せる所はマスいっぱい（第43版）
      var tc=ev.target.closest&&ev.target.closest('td.tcell');
      if(tc && !ev.target.closest('textarea,button,select,input,.merge-bar') && focusTextCell(tc, ev.clientY)) ev.preventDefault();
    }, true);
    tb.addEventListener('mousemove', function(ev){
      if(!dragStart) return;
      var c=cellOfElement(ev.target); if(!c) return;
      if(!dragSelecting && (c.ri!==dragStart.ri || c.gc!==dragStart.gc)){
        dragSelecting=true; selAnchor=dragStart; blurGridField(); tb.style.userSelect='none';
      }
      if(dragSelecting){
        ev.preventDefault(); selEnd=c; setRectSelection(dragStart,c); refreshSelHighlight();
        var s=window.getSelection&&window.getSelection(); if(s&&s.removeAllRanges) s.removeAllRanges();
      }
    }, true);
    document.addEventListener('mouseup', function(){
      if(dragSelecting||suppressPending){ suppressNextClick=true; setTimeout(function(){ suppressNextClick=false; },0); }
      dragStart=null; dragSelecting=false; suppressPending=false; tb.style.userSelect='';
    }, true);
    // ドラッグ・Shift/Ctrl＋クリックの直後の click で、◯×の切り替えや「＋」が動かないように吸収
    tb.addEventListener('click', function(ev){
      if(suppressNextClick){ ev.preventDefault(); ev.stopPropagation(); }
    }, true);
    // Tab などでマスへ移ったら、そのマスを今のマスにする（Excel と同じ）
    tb.addEventListener('focusin', function(ev){
      var c=cellOfElement(ev.target); if(!c||dragSelecting) return;
      if(!selSet.has(selKey(c.ri,c.gc))){ selectOne(c); refreshSelHighlight(); }
    });
    // 右クリックメニュー
    tb.addEventListener('contextmenu', function(ev){
      var c=cellOfElement(ev.target);
      if(!c){ hideCellMenu(); return; }
      ev.preventDefault();
      if(!selSet.has(selKey(c.ri,c.gc))){ selectOne(c); refreshSelHighlight(); }
      showCellMenu(ev.clientX, ev.clientY, c);
    });
    document.addEventListener('click', hideCellMenu);
    document.addEventListener('copy', onGridCopy);
    document.addEventListener('cut', onGridCut);
    document.addEventListener('paste', onGridPaste);
    document.addEventListener('keydown', onGridKeydown);
    // まとめたボタンの中身: 外を押したら閉じる・上下の矢印で選ぶ・Esc で閉じる
    document.addEventListener('click', function(ev){ if(!(ev.target.closest&&ev.target.closest('.dd'))) closeDd(); });
    document.querySelectorAll('.dd-menu').forEach(function(menu){
      menu.addEventListener('keydown', function(ev){
        var items=[].slice.call(menu.querySelectorAll('button')), i=items.indexOf(document.activeElement);
        if(ev.key==='ArrowDown'){ ev.preventDefault(); items[(i+1)%items.length].focus(); }
        else if(ev.key==='ArrowUp'){ ev.preventDefault(); items[(i-1+items.length)%items.length].focus(); }
        else if(ev.key==='Escape'){ ev.preventDefault(); var btn=menu.parentNode.querySelector('[aria-haspopup]'); closeDd(); if(btn) btn.focus(); }
      });
    });
  }
  // ---- まとめたボタン（押すと中身を選ぶ。選んだ後の確認と動きは前と同じ）----
  function toggleDd(id){
    var dd=document.getElementById(id), open=!dd.classList.contains('open');
    closeDd();
    if(open){
      dd.classList.add('open'); dd.querySelector('[aria-haspopup]').setAttribute('aria-expanded','true');
      var m=dd.querySelector('.dd-menu'); m.style.left=''; m.style.right='';
      if(m.getBoundingClientRect().right>window.innerWidth-8){ m.style.left='auto'; m.style.right='0'; } // 右の端ではボタンの右に揃える（はみ出さない）
      var f=dd.querySelector('.dd-menu button'); if(f) f.focus();
    }
  }
  function closeDd(){ document.querySelectorAll('.dd.open').forEach(function(d){ d.classList.remove('open'); d.querySelector('[aria-haspopup]').setAttribute('aria-expanded','false'); }); }
  function ddRun(fn){ closeDd(); fn(); }

  // ---- 週境界の月曜ミラー ----
  // 前週の右端月曜と次週の左端月曜は同じ日。どちらかを編集したら、
  // 隣接週の同名商品の同じ日へ deep copy でミラーする（元 propagateBoundaryEdit 相当）。
  function syncBoundary(ri,di){
    var wk=planData.weeks[curWeek];
    var row=wk.rows[ri];
    if(!row||!row.name||row.user_added) return;
    var dstr=wk.dates[di];
    var targets=[];
    if(di===0 && curWeek>0){
      var pw=planData.weeks[curWeek-1];
      if(pw.dates[pw.dates.length-1]===dstr) targets.push({wk:pw, d:pw.dates.length-1});
    }
    if(di===wk.dates.length-1 && curWeek<planData.weeks.length-1){
      var nw=planData.weeks[curWeek+1];
      if(nw.dates[0]===dstr) targets.push({wk:nw, d:0});
    }
    targets.forEach(function(t){
      t.wk.rows.forEach(function(r){
        if(r.name===row.name && !r.user_added && r.category===row.category){
          r.days[t.d]=JSON.parse(JSON.stringify(row.days[di]));
        }
      });
    });
  }

  function setDayActive(row,d,active){
    var dd=row.days[d]; dd.is_active=active;
    if(active){
      if(!dd.morning||!(parseInt(dd.morning.val,10)>0)) dd.morning={val:planData.scale_lot,is_modified:true,formula:'=$D$2'};
      if(!dd.evening) dd.evening={val:0,is_modified:false,formula:''};
      if(dd.follow===undefined||dd.follow==='') dd.follow='×';
    }
  }

  function saveCorrection(row){
    if(!row.name) return;
    // 次の自動保存に相乗りさせる（pushUndo が自動保存を予約済み）。以前は直すたびに別の呼び出しで、失敗しても誰も気づかなかった
    pendingLearn.custom_corrections[row.name]={call_no:row.call_no||'',price:row.price||''};
    schedulePersist();
  }

  function updateWarn(wk){
    var criticals=[];
    wk.rows.forEach(function(row){
      if(!row.name) return;
      row.days.forEach(function(dd){
        if(dd.is_active){
          if(dd.morning && parseInt(dd.morning.val,10)>=99) criticals.push('「'+row.name+'」朝の製造数が過大('+dd.morning.val+')');
          if(dd.evening && parseInt(dd.evening.val,10)>=99) criticals.push('「'+row.name+'」夕の製造数が過大('+dd.evening.val+')');
        }
      });
    });
    var b=document.getElementById('bannerWarn');
    if(criticals.length){ b.style.display='block'; b.textContent='⚠️ 要確認: '+criticals.slice(0,4).join(' ／ ')+(criticals.length>4?' 他':''); }
    else b.style.display='none';
  }

  function confirmGenerate(){
    if(READ_ONLY){ toast('本部のアカウントは見るだけです（出力は店のアカウントで）'); return; }
    // 表示中の週だけを出力（週間1枚＋日別7枚＋自店インプロが末尾配置なら8枚目）
    var wkNum=planData.weeks[curWeek].num;
    // 出力前に計画・学習を保存。保存中でも飛ばさず、完了後すぐ続けて保存する（関所の仕組みを使う）。
    // 出力そのものは画面の planData を送るので、保存の完了は待たない。
    flushPersist(function(){});
    showOverlay('第'+wkNum+'週をスプレッドシートに出力中...');
    google.script.run.withSuccessHandler(function(res){
      hideOverlay();
      // 出力→案内→確認して配布/印刷 の流れ。自動でタブを開く方式は GAS の
      // サンドボックス/ポップアップブロックで失敗することがあるため、
      // 必ず案内モーダルを出し、ユーザーのクリック（アンカー）で確実に開く。
      // どのブック（店舗）へ出したかを必ず見せる。出力先は店舗ごとに別スプレッドシート。
      var msg='第'+wkNum+'週を出力しました（'+res.sheets.length+'枚: 週間＋日別）'+(res.book?' ｜ 出力先: '+res.book:'');
      // ★第44版: 店のアカウントにはブックのアドレスを返さない（PO のドライブの物＝開けない）。続けて印刷用PDFへ案内する
      if(res.url) genDoneShow(msg, '開いたスプレッドシートで内容を確認し、そのまま印刷・配布できます。', { href:res.url, text:'📄 スプレッドシートを開いて確認' }, null, false);
      else genDoneShow(msg, '印刷は「🖨️ 印刷用PDFを作る」から（この週の日別シートを1つのPDFにまとめます）。', null, null, true);
    }).withFailureHandler(function(e){
      hideOverlay();
      alert('出力エラー: '+e.message);
    }).generateWeeklySheets(planData.store_name,planData,planData.department,wkNum,userEmail,userSignature);
  }

  // ===== 利用ガイド（第45版）=====
  // 本文は窓口（Guide.gs）から。役割に合わない節は窓口が送らない。届いた本文は決まったタグと属性だけを残して組み直す（スクリプト・on〜 は残らない）。
  // 左の目次と本文が連動。本文の札（data-go）を押すと、ガイドを閉じて画面のその場所へ行って光らせ、右上の「← 利用ガイドに戻る」で元の位置へ戻る。
  var GUIDE_GO={ start:1, promo:1, admin:1, toolbar:1, triage:1, grid:1, learn:1 };
  var GUIDE_NEED_ED={ toolbar:1, triage:1, grid:1, learn:1 };
  var GUIDE_ALLOW={ SECTION:['id'], H3:['id'], H4:[], P:['class'], UL:['class'], OL:[], LI:[], STRONG:[], B:[], SMALL:[], BR:[], FIGURE:['class'],
    BUTTON:['type','data-go','data-to','class'], SPAN:['class'], TABLE:['class'], THEAD:[], TBODY:[], TR:[], TH:['scope'], TD:[], DIV:['class'],
    svg:['viewBox','role','aria-label'], g:['class'], rect:['x','y','width','height','rx','class'], text:['x','y','class'], tspan:['x','y','dy','class'],
    path:['d','class'], circle:['cx','cy','r','class'], line:['x1','y1','x2','y2','class'], polygon:['points','class'] };
  var guide={ loaded:false, busy:false, pre:null, last:null, backY:null, pin:'' };
  function guideInit(){
    var b=document.getElementById('sjGuideBtn'); if(!b || !b.hidden) return;
    b.hidden=false; document.body.classList.add('sj-has-guide');
    b.addEventListener('click', openGuide);
    ['pointerenter','focus'].forEach(function(ev){ b.addEventListener(ev, prefetchGuide); }); // 押す前に受け取り始める（開く人にだけ・ログイン直後には呼ばない）
    document.getElementById('sjGuideClose').addEventListener('click', closeGuide);
    document.getElementById('sjGuideTop').addEventListener('click', function(){ guide.pin=''; document.getElementById('sjGuideBody').scrollTop=0; guideSpy(); });
    document.getElementById('sjGuideBack').addEventListener('click', function(){ var y=guide.backY; openGuide(); if(y!=null && guide.loaded){ document.getElementById('sjGuideBody').scrollTop=y; guideSpy(); } });
    document.getElementById('sjGuideBody').addEventListener('scroll', function(){ guideSpy(); }, { passive:true });
    ['wheel','touchstart','keydown','mousedown'].forEach(function(ev){ document.getElementById('sjGuideBody').addEventListener(ev, function(){ guide.pin=''; }, { passive:true }); });
    document.addEventListener('keydown', function(e){ if(e.key==='Escape' && !document.getElementById('sjGuide').hidden){ e.stopPropagation(); closeGuide(); } }, true);
  }
  function guideFetch(){ return new Promise(function(ok,ng){ google.script.run.withSuccessHandler(ok).withFailureHandler(ng).getGuide(); }); }
  function prefetchGuide(){ if(guide.pre || guide.loaded || guide.busy) return; guide.pre=guideFetch(); guide.pre.catch(function(){ /* 開くときに受け取り直す */ }); }
  function sanitizeGuide(html){
    var doc=new DOMParser().parseFromString('<div>'+String(html||'')+'</div>','text/html');
    var SVG='http://www.w3.org/2000/svg';
    function clean(node,out){
      Array.prototype.forEach.call(node.childNodes, function(n){
        if(n.nodeType===3){ out.appendChild(document.createTextNode(n.nodeValue)); return; }
        if(n.nodeType!==1) return;
        var isSvg=n.namespaceURI===SVG, name=isSvg?n.localName:n.tagName, allow=GUIDE_ALLOW[name];
        if(!allow){ clean(n,out); return; }
        var e=isSvg?document.createElementNS(SVG,name):document.createElement(name);
        allow.forEach(function(a){
          if(!n.hasAttribute(a)) return; var v=n.getAttribute(a);
          if(a==='data-go' && !GUIDE_GO[v]) return;
          if(a==='data-to' && !/^g-[a-z0-9-]+$/.test(v)) return;
          if(a==='type' && v!=='button') return;
          e.setAttribute(a,v);
        });
        clean(n,e); out.appendChild(e);
      });
    }
    var frag=document.createDocumentFragment(); clean(doc.body.firstChild,frag); return frag;
  }
  function openGuide(){
    guide.last=document.activeElement;
    document.getElementById('sjGuideBack').hidden=true;
    document.getElementById('sjGuide').hidden=false; document.getElementById('sjGuideClose').focus();
    if(!guide.loaded && !guide.busy) loadGuide();
  }
  function closeGuide(){ document.getElementById('sjGuide').hidden=true; if(guide.last && guide.last.focus) guide.last.focus(); }
  function loadGuide(){
    var body=document.getElementById('sjGuideBody'); body.textContent=''; guide.busy=true;
    var w=Mitsubachi.wait(body,{ text:'利用ガイドを読んでいます…', delay:BEE_HINT_MS, slowMs:BEE_SLOW_MS, slowText:BEE_SLOW_TEXT });
    var p=guide.pre || guideFetch(); guide.pre=null;
    p.catch(function(){ return guideFetch(); }).then(function(d){
      w.end(); guide.busy=false; body.textContent='';
      body.appendChild(sanitizeGuide(d && d.html));
      document.getElementById('sjGuideTitle').textContent=(d && d.title) || 'シジスル利用ガイド';
      var nav=document.getElementById('sjGuideNav'); nav.textContent='';
      body.querySelectorAll('section').forEach(function(s,i){
        var h=s.querySelector('h3'); if(!h) return; if(!s.id) s.id='g-'+i;
        var a=document.createElement('a'); a.href='#'+s.id; a.setAttribute('data-g',s.id); a.textContent=h.textContent;
        a.addEventListener('click', function(e){ e.preventDefault(); guideScroll(s); });
        nav.appendChild(a);
      });
      body.querySelectorAll('button[data-go]').forEach(function(b){ b.addEventListener('click', function(){ guideJump(b.getAttribute('data-go')); }); });
      body.querySelectorAll('button[data-to]').forEach(function(b){ b.addEventListener('click', function(){ var s=document.getElementById(b.getAttribute('data-to')); if(s) guideScroll(s); }); });
      guide.loaded=true; guideSpy();
    }).catch(function(e){
      w.end(); guide.busy=false; body.textContent='';
      Mitsubachi.error(body,{ title:'利用ガイドを開けませんでした', text:(e && e.message) || '通信を確かめて、もう一度お試しください。', retryLabel:'もう一度', onRetry:function(){ loadGuide(); }, size:'s64' });
    });
  }
  function guideScroll(sec){ var body=document.getElementById('sjGuideBody'); guide.pin=sec.id; body.scrollTop=body.scrollTop+sec.getBoundingClientRect().top-body.getBoundingClientRect().top-8; guideSpy(); }
  function guideSpy(){
    var body=document.getElementById('sjGuideBody'), top=body.getBoundingClientRect().top+30, secs=body.querySelectorAll('section'), cur='';
    secs.forEach(function(s){ if(s.getBoundingClientRect().top<=top) cur=s.id; });
    if(!cur && secs.length) cur=secs[0].id;
    if(body.scrollTop>0 && body.scrollTop+body.clientHeight>=body.scrollHeight-2){ var bb=body.getBoundingClientRect().bottom; secs.forEach(function(s){ if(s.getBoundingClientRect().top<bb-40) cur=s.id; }); } // いちばん下まで送ったら、見えている最後の節
    if(guide.pin && document.getElementById(guide.pin)) cur=guide.pin;
    document.getElementById('sjGuideNav').querySelectorAll('a').forEach(function(a){ a.setAttribute('aria-current', a.getAttribute('data-g')===cur?'true':'false'); });
  }
  // ガイドの札から画面のその場所へ。計画を開いていないのに表の所を選んだときは、計画を開くボタンへ案内する
  function guideJump(go){
    if(!GUIDE_GO[go] || (go==='admin' && document.body.getAttribute('data-role')!=='PO')) return; // 管理者の所は、管理者の画面だけ（窓口も管理者にしか答えない）
    guide.backY=document.getElementById('sjGuideBody').scrollTop;
    closeGuide();
    var back=document.getElementById('sjGuideBack'); back.hidden=false;
    var inEd=document.getElementById('editor').classList.contains('show');
    if(GUIDE_NEED_ED[go] && !inEd){ go='start'; toast('先に「計画の編集・出力を開始」で計画を開きます'); }
    if(go==='learn'){ openLearnMgr(); return; }
    function land(id){
      var t=document.getElementById(id); if(!t) return;
      if(t.offsetParent===null && id==='triagePanel') t=document.getElementById('tblWrap');
      var y=Math.max(0, window.scrollY+t.getBoundingClientRect().top-80); window.scrollTo(0,y);
      t.classList.remove('sj-lit'); void t.offsetWidth; t.classList.add('sj-lit');
    }
    if(go==='start' || go==='promo' || go==='admin'){
      var to=function(){ switchTab(go==='admin'?'admin':'user'); land(go==='start'?'btnStart':go==='promo'?'promoSort':'panelAdmin'); };
      if(inEd) flushThen(function(){ exitEditorNow(); to(); }); else to(); // 計画を開いていたら、保存を書き終えてから戻る
      return;
    }
    land(go==='toolbar'?'edNav':go==='triage'?'triagePanel':'tblWrap');
  }
