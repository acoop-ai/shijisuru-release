// 自動で作った物（_dev/build_release.js・版 1209-2256）。index.html の on〜="…" を、CSP で動く形にした。手で直さない（直すのは index.html）。
// 原本と同じに: this＝その要素・event＝その出来事・false を返したら既定の動きを止める。
(function () {
  var H = {
    h0: function (event) { closeLearnMgr()
    },
    h1: function (event) { switchTab('user')
    },
    h2: function (event) { switchTab('admin')
    },
    h3: function (event) { onRegion()
    },
    h4: function (event) { checkStart()
    },
    h5: function (event) { startEditing()
    },
    h6: function (event) { importAll()
    },
    h7: function (event) { showLog()
    },
    h8: function (event) { if(event.key==='Enter')runCatalogInspect()
    },
    h9: function (event) { runCatalogInspect()
    },
    h10: function (event) { runPlanInspect()
    },
    h11: function (event) { runSalvagePreview()
    },
    h12: function (event) { doRecover()
    },
    h13: function (event) { importLearned()
    },
    h14: function (event) { importGlobal()
    },
    h15: function (event) { exitEditor()
    },
    h16: function (event) { goTop()
    },
    h17: function (event) { switchMonth()
    },
    h18: function (event) { switchWeek(-1)
    },
    h19: function (event) { switchWeek(1)
    },
    h20: function (event) { confirmGenerate()
    },
    h21: function (event) { undoLast()
    },
    h22: function (event) { addNewRow()
    },
    h23: function (event) { toggleDd('ddCopy')
    },
    h24: function (event) { ddRun(copyInstorePromoFromPrev)
    },
    h25: function (event) { ddRun(copyMonthlySpecialFromPrev)
    },
    h26: function (event) { toggleDd('ddRebuild')
    },
    h27: function (event) { ddRun(refreshMonthlyFromSummary)
    },
    h28: function (event) { ddRun(rebuildThisWeek)
    },
    h29: function (event) { ddRun(rebuildKeepFixed)
    },
    h30: function (event) { restoreFromOutput()
    },
    h31: function (event) { exportPrintPdf()
    },
    h32: function (event) { openLearnMgr()
    },
    h33: function (event) { document.getElementById('genDone').style.display='none';exportPrintPdf(true)
    },
    h34: function (event) { document.getElementById('genDone').style.display='none'
    },
    h35: function (event) { toggleTriage()
    },
    h36: function (event) { triageSelectAll(this.checked)
    },
    h37: function (event) { applyTriageBulk()
    }
  };
  function wire(el) {
    String(el.getAttribute('data-sj-on') || '').split(' ').forEach(function (pair) {
      var i = pair.indexOf(':'), type = pair.slice(0, i), id = pair.slice(i + 1);
      if (!type || !Object.prototype.hasOwnProperty.call(H, id)) return;
      el.addEventListener(type, function (event) { if (H[id].call(el, event) === false) event.preventDefault(); });
    });
  }
  Array.prototype.forEach.call(document.querySelectorAll('[data-sj-on]'), wire);
})();
