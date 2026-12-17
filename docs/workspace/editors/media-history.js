'use strict';

// Each tab stores only a rectangle in the original bitmap and a quarter-turn,
// or three clip settings. No canvases or encoded video are held by the history.
function installHistory() {
  const pixel = tool === 'pixel';
  const fields = pixel ? ['light','width','format'] : ['start','end','mute'];
  const initial = pixel ? {x:0,y:0,w:original.width,h:original.height,turn:0} : {};
  const read = id => id === 'mute' ? $(id).checked : $(id).value;
  for (const id of fields) initial[id] = read(id);
  const keys = Object.keys(initial);
  const equal = (a,b) => keys.every(key => a[key] === b[key]);
  const states = [initial];
  let at = 0, saved = initial, editing = null;
  const undo = document.createElement('button'), redo = document.createElement('button');
  undo.id = 'undo';
  redo.id = 'redo';
  undo.textContent = '撤销';
  redo.textContent = '重做';
  const modifier = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+';
  undo.title = '撤销（' + modifier + 'Z）';
  redo.title = '重做（' + modifier + 'Shift+Z）';
  undo.onclick = () => step(false);
  redo.onclick = () => step(true);
  document.querySelector('main > .bar').prepend(undo,redo);

  function refresh() {
    undo.disabled = at === 0;
    redo.disabled = at === states.length-1;
    dirty = !equal(states[at],saved);
  }
  function record(next,field = null) {
    if (equal(next,states[at])) return;
    // One continuous slider gesture or number edit is a single operation.
    if (field && field === editing) {
      states[at] = next;
      if (equal(next,states[at-1])) {
        states.pop();
        at--;
        field = null;
      }
    } else {
      states.splice(at+1,states.length,next);
      if (states.length > 81) states.shift();
      else at++;
    }
    editing = field;
    refresh();
  }
  function step(redo) {
    const index = at + (redo ? 1 : -1);
    if (!states[index]) return;
    editing = null;
    restore(states[index]);
    at = index;
    refresh();
  }
  step.snapshot = () => {
    editing = null;
    return states[at];
  };
  step.changed = (snapshot = saved) => !equal(states[at],snapshot);
  step.saved = snapshot => {
    saved = snapshot;
    refresh();
  };

  function restore(next, force = false) {
    if (pixel) {
      const {x,y,w,h,turn} = next;
      if (force || ['x','y','w','h','turn'].some(key => next[key] !== states[at][key])) {
        canvas.width = turn % 2 ? h : w;
        canvas.height = turn % 2 ? w : h;
        ctx.setTransform(...[[1,0,0,1,0,0],[0,1,-1,0,h,0],[-1,0,0,-1,w,h],[0,-1,1,0,0,w]][turn]);
        ctx.drawImage(original,x,y,w,h,0,0,w,h);
        ctx.resetTransform();
        sync();
      }
    } else finish();
    for (const id of fields) {
      if (id === 'mute') $(id).checked = next[id];
      else $(id).value = next[id];
    }
    if (pixel) {
      $('light').oninput();
      $('format').dispatchEvent(new Event('change'));
    }
  }

  for (const id of fields) {
    const el = $(id);
    el.addEventListener('input', () => record({...states[at],[id]:read(id)},id));
    for (const event of ['change','blur']) el.addEventListener(event, () => { editing = null; });
  }
  if (pixel) {
    function transformImage(next) {
      next.width = String(next.turn % 2 ? next.h : next.w);
      restore(next,true);
      record(next);
    }
    $('rotate').onclick = () => transformImage({...states[at],turn:(states[at].turn+1)%4});
    $('crop').onclick = () => {
      if (!selection || box.hidden) return;
      const {x,y,w,h,turn} = states[at];
      const [a,b,c,d] = selection;
      // Map the selected rectangle back through the current rotation.
      const [left,top,width,height] = [
        [a,b,c,d], [b,h-a-c,d,c], [w-a-c,h-b-d,c,d], [w-b-d,a,d,c]
      ][turn];
      transformImage({...states[at],x:x+left,y:y+top,w:width,h:height});
    };
    $('reset').onclick = () => {
      restore(initial,true);
      record(initial);
    };
  } else {
    for (const [button,id] of [['markIn','start'],['markOut','end']]) {
      $(button).addEventListener('click', () => record({...states[at],[id]:read(id)}));
    }
  }
  refresh();
  return step;
}
