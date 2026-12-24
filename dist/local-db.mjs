// Each store maps to its createObjectStore options.
export function localDatabase(name,stores,label){
  let connection;
  function open(){
    if(!connection)connection=new Promise((resolve,reject)=>{
      const req=indexedDB.open(name,1);
      req.onupgradeneeded=()=>{
        const db=req.result;
        for(const [store,options] of Object.entries(stores))if(!db.objectStoreNames.contains(store))db.createObjectStore(store,options);
      };
      req.onsuccess=()=>resolve(req.result);
      req.onerror=()=>reject(req.error??new Error('Could not open '+label));
      req.onblocked=()=>reject(new Error('The '+label+' is blocked by another tab'));
    }).catch(error=>{connection=undefined;throw error});
    return connection;
  }
  return async function transaction(names,mode,action){
    const db=await open();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(names,mode);
      let result;
      tx.oncomplete=()=>resolve(result?.result);
      tx.onerror=()=>reject(tx.error??new Error('Local storage failed'));
      tx.onabort=()=>reject(tx.error??new Error('Local storage was aborted'));
      try{result=action(tx)}catch(error){tx.abort();reject(error)}
    });
  };
}
