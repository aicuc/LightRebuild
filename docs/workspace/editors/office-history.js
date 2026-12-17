'use strict';

// Installed once per editor, after its file has loaded. A save records its
// starting revision, so finishing an older write never clears newer edits.
function installHistory() {
  const undo = $('undo') || document.querySelector('[data-cmd=undo]') || document.createElement('button');
  const redo = document.createElement('button');
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  undo.id = 'undo';
  redo.id = 'redo';
  undo.textContent = '撤销';
  redo.textContent = '重做';
  undo.title = mac ? '撤销（⌘Z）' : '撤销（Ctrl+Z）';
  redo.title = mac ? '重做（⌘Shift+Z）' : '重做（Ctrl+Y / Ctrl+Shift+Z）';
  if (!undo.isConnected) $('open').after(undo);
  undo.after(redo);
  undo.onmousedown = redo.onmousedown = e => e.preventDefault();
  undo.onclick = () => step(false);
  redo.onclick = () => step(true);

  const native = tool === 'write';
  const past = [], future = [];
  let revision = 0, serial = 0, pending = false, group, lastTime = 0, composition;
  let saved = native ? paper.innerHTML : revision;
  function refresh() {
    undo.disabled = native ? !document.queryCommandEnabled('undo') : !pending && !past.length;
    redo.disabled = native ? !document.queryCommandEnabled('redo') : pending || !future.length;
  }
  function flush() {
    if (composition || (tool === 'grid' && document.activeElement.matches('.cell,#fx'))) document.activeElement.blur();
    group = null;
  }
  function step(forward) {
    if (document.body.classList.contains('show')) return;
    if (native) {
      paper.focus({preventScroll:true});
      document.execCommand(forward ? 'redo' : 'undo');
      stats();
    } else {
      flush();
      const command = (forward ? future : past).pop();
      if (!command) return;
      command.apply(forward ? command.after : command.before);
      revision = forward ? command.to : command.from;
      (forward ? past : future).push(command);
    }
    dirty = step.changed(saved);
    refresh();
  }
  step.snapshot = () => {
    flush();
    // Re-establish the caret to end Chromium's current typing transaction.
    // Otherwise the next undo can remove text typed before the save as well.
    if (native) {
      const selection = getSelection();
      if (selection?.isCollapsed && selection.rangeCount && paper.contains(selection.anchorNode)) {
        const caret = selection.getRangeAt(0).cloneRange();
        selection.removeAllRanges();
        selection.addRange(caret);
      }
    }
    return native ? paper.innerHTML : revision;
  };
  step.changed = (token = saved) => pending || token !== (native ? paper.innerHTML : revision);
  step.saved = token => {
    saved = token;
    dirty = step.changed(saved);
  };

  // Only commit a composition once the user accepts it. Cancelled IME input
  // must leave the redo stack and the saved revision intact.
  function finishComposition() {
    if (!composition) return;
    const {before,after,apply,cost} = composition;
    composition = null;
    pending = false;
    if (typeof before === 'string' ? before !== after : before.text !== after.text) {
      record(before,after,apply,null,cost);
    } else {
      dirty = step.changed();
      refresh();
    }
  }
  function record(before,after,apply,event,cost = 0) {
    if (event?.isComposing) {
      composition = {before:composition?.before ?? before,after,apply,cost};
      pending = true;
      refresh();
      return;
    }
    // Coalesce a typing burst in one text box, but keep pastes separate.
    const typing = event && ((event.inputType === 'insertText' && event.data?.length === 1) ||
      /^deleteContent(Forward|Backward)$/.test(event.inputType));
    const key = typing ? event.target : null, now = performance.now();
    const last = past.at(-1);
    if (key && key === group && last && now-lastTime < 800) {
      last.after = after;
      last.to = ++serial;
      last.cost = Math.max(last.cost,cost);
    } else {
      past.push({before,after,apply,from:revision,to:++serial,cost});
    }
    revision = serial;
    pending = false;
    future.length = 0;
    group = key;
    lastTime = now;
    let size = past.reduce((sum,entry)=>sum+entry.cost,0);
    while (past.length > 1 && (past.length > 50 || size > 8*1024*1024)) size -= past.shift().cost;
    dirty = true;
    refresh();
  }

  if (native) {
    // Preserve Chromium's undo transactions for rich text, formatting and IME.
    paper.addEventListener('input',e => {
      if (e.inputType === 'historyUndo' || e.inputType === 'historyRedo') dirty = step.changed(saved);
      refresh();
    });
    document.addEventListener('selectionchange',refresh);
  } else {
    for (const type of ['compositionstart','compositionend','pointerdown','focusout']) {
      document.addEventListener(type,() => { group = null; });
    }
    document.addEventListener('beforeinput',e => {
      if (!e.cancelable || e.isComposing || !['historyUndo','historyRedo'].includes(e.inputType)) return;
      e.preventDefault();
      step(e.inputType === 'historyRedo');
    });
  }

  if (tool === 'grid') {
    // Track only the touched rows, and the original sheet and page. Use one
    // chronological history across the workbook, even after switching sheets.
    const sizeOf = data => data.reduce((n,row)=>n+(row?.reduce((s,v)=>s+(v?.length||0),0)||0),0);
    gridHistory = {
      refresh,
      change(before,after) {
        const sheet = active;
        record(before,after,state => {
          keepSheet();
          const dest = workbook[sheet];
          dest.rows.length = state.len;
          for (let i=0; i<state.data.length; i++) dest.rows[state.r+i] = state.data[i]?.slice();
          Object.assign(dest,{count:state.count,cols:state.cols,page:state.page});
          switchSheet(sheet);
        },null,sizeOf(before.data)+sizeOf(after.data));
      }
    };
    document.addEventListener('input',e => {
      if (!e.target.matches('.cell,#fx')) return;
      pending = true;
      dirty = true;
      refresh();
    });
    document.addEventListener('focusout',e => {
      if (pending && e.target.matches('.cell,#fx')) {
        pending = false;
        dirty = step.changed(saved);
        refresh();
      }
    });
    for (const id of ['row','col']) {
      const add = $(id).onclick;
      $(id).onclick = () => {
        const before = gridRange();
        add();
        gridHistory.change(before,gridRange());
      };
    }
    $('new').onclick = () => {
      if (!confirm('确定清空所有工作表？可用撤销恢复。')) return;
      keepSheet();
      const old = {book:workbook,sheet:active};
      const empty = {book:[{name:'Sheet1',rows:[],count:SIZE,cols:8,page:0,historyLog:[]}],sheet:0};
      const restore = state => useWorkbook(state.book,state.sheet);
      restore(empty);
      record(old,empty,restore,null,old.book.reduce((n,s)=>n+sizeOf(s.rows),0));
    };
  }

  if (tool === 'slides') {
    document.addEventListener('compositionend',finishComposition);
    if (input.hidden) {
      recordRunEdit = (e,before,after,apply) => record(before,after,apply,e,before.length+after.length);
    } else {
      const snapshot = () => ({text:input.value,index,start:input.selectionStart,end:input.selectionEnd,top:input.scrollTop});
      let before = snapshot(), theme = $('theme').selectedIndex;
      const renderInput = input.oninput, add = $('add').onclick;
      input.onbeforeinput = () => { before = snapshot(); };
      $('add').onclick = () => { before = snapshot(); add(); };
      input.oninput = e => {
        renderInput();
        const after = snapshot();
        if (before.text !== after.text) record(before,after,state => {
          input.value = state.text;
          input.setSelectionRange(state.start,state.end);
          input.scrollTop = state.top;
          index = state.index;
          render();
          before = state;
        },e,before.text.length+after.text.length);
        before = after;
      };
      $('theme').addEventListener('change',() => {
        const next = $('theme').selectedIndex;
        record(theme,next,value => {
          $('theme').selectedIndex = theme = value;
          $('theme').onchange();
        });
        theme = next;
      });
    }
  }
  refresh();
  return step;
}
