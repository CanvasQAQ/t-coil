// Keep the existing, synchronous draft format for ordinary edits. Only the
// immutable Touchstone text lives in IndexedDB, shared by both history slots.
(function (root) {
  'use strict';

  function create(key,notify) {
    const W=root.Workspace, N=root.Network;
    const ids=new WeakMap(), stored=new Set();
    let db, active=new Set(), pending=null, busy=false, disabled=false;

    async function files(mode,run) {
      db ??= await new Promise((resolve,reject)=>{
        const open=indexedDB.open(key,1);
        open.onupgradeneeded=()=>open.result.createObjectStore('files');
        open.onsuccess=()=>resolve(open.result);
        open.onerror=open.onblocked=reject;
      });
      return new Promise((resolve,reject)=>{
        const tx=db.transaction('files',mode);
        tx.oncomplete=()=>resolve();
        tx.onabort=()=>reject(tx.error);
        run(tx.objectStore('files'));
      });
    }

    async function load() {
      try {
        const text=localStorage.getItem(key);
        if (!text) return null;
        const draft=JSON.parse(text), current=draft.current ?? text;
        const result={current:W.parse(current),undo:draft.undo?W.parse(draft.undo):null,
          version:JSON.parse(current).version};
        if (draft.files) {
          const reads=new Map(), cache=new Map();
          await files('readonly',store=>{
            for (const {id} of Object.values(draft.files)) {
              if (!reads.has(id)) reads.set(id,store.get(id));
            }
          });
          for (const slot of ['current','undo']) {
            const ref=draft.files[slot];
            if (!ref) continue;
            const {id,name,order,loads,r1}=ref, signature=JSON.stringify(ref);
            if (!cache.has(signature)) {
              const spec={name,order,loads,r1,text:reads.get(id).result};
              ids.set(N.prepare(spec).raw,id);
              cache.set(signature,spec);
            }
            result[slot].network=cache.get(signature);
            active.add(id);
            stored.add(id);
          }
        }
        return result;
      } catch {
        disabled=true;
        notify('无法读取上次的草稿，请用「保存方案」保留修改。');
        return null;
      }
    }

    function fail() {
      disabled=true;
      pending=null;
      notify('无法自动保存，请用「保存方案」保留修改。');
    }
    function publish() {
      localStorage.setItem(key,pending.text);
      active=new Set(pending.blobs.keys());
      pending=null;
    }

    // A file write can outlive a slider drag, undo or removal. Publish only
    // the latest snapshot, and retire old files only after the pointer switches.
    async function flush() {
      busy=true;
      try {
        while (pending || stored.size>active.size) {
          if (pending) {
            const additions=[...pending.blobs].filter(([id])=>!stored.has(id));
            if (!additions.length) { publish(); continue; }
            await files('readwrite',store=>additions.forEach(([id,text])=>store.put(text,id)));
            for (const [id] of additions) stored.add(id);
          } else {
            const stale=[...stored].filter(id=>!active.has(id));
            // An undo during deletion must reinsert the file before publishing.
            for (const id of stale) stored.delete(id);
            await files('readwrite',store=>stale.forEach(id=>store.delete(id)));
          }
        }
      } catch { fail(); }
      finally { busy=false; }
    }

    function save(current,undo) {
      if (disabled) return;
      try {
        const refs={}, blobs=new Map();
        function pack(state,slot) {
          if (!state?.network) return state ? W.serialize(state) : null;
          const {name,text,order,loads,r1}=state.network;
          const {raw}=N.prepare(state.network);
          if (!ids.has(raw)) ids.set(raw,crypto.getRandomValues(new Uint32Array(4)).join('-'));
          const id=ids.get(raw);
          refs[slot]={id,name,order,loads,r1};
          blobs.set(id,text);
          return W.serialize({...state,network:null});
        }
        const record={current:pack(current,'current'),undo:pack(undo,'undo')};
        if (blobs.size) record.files=refs;
        pending={text:JSON.stringify(record),blobs};
        if ([...blobs.keys()].every(id=>stored.has(id))) publish();
        if (!busy && (pending || stored.size>active.size)) flush();
      } catch { fail(); }
    }
    return {load,save};
  }
  root.Drafts={create};
})(globalThis);
