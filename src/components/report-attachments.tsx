"use client";
import { useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { Attachment } from "@/lib/report-data";
import { removeDraftAttachment } from "@/app/(workspace)/projects/[id]/rapporti/actions";
import { UiIcon } from "./ui-icon";

export function ReportAttachments({project,report,title,version,files,mode}:{project:string;report:string;title:string;version:number;files:Attachment[];mode:"view"|"draft"|"correct"|"editor"}){
 const dialog=useRef<HTMLDialogElement>(null);
 const heading=useId();
 const router=useRouter();
 const [error,setError]=useState("");
 const [pending,start]=useTransition();
 const base="/projects/"+project+"/rapporti";
 function remove(file:Attachment){
   if(mode==="editor"){
     window.dispatchEvent(new CustomEvent("report-remove-attachment",{detail:{report,file:file.file_id}}));
     dialog.current?.close();return;
   }
   if(mode==="correct"){
     router.push(base+"?correct="+report+"&omit="+file.file_id);
     dialog.current?.close();return;
   }
   if(!window.confirm("Rimuovere "+file.filename+" dalla bozza?")) return;
   start(async()=>{
     const message=await removeDraftAttachment(project,report,version,file.file_id);
     setError(message);
     if(!message){dialog.current?.close();router.refresh();}
   });
 }
 if(!files.length) return <span aria-label="Nessun allegato">0</span>;
 return <><button type="button" className="report-file-count" aria-label={files.length+" allegati · "+title} aria-haspopup="dialog" onClick={()=>{setError("");dialog.current?.showModal();}}>{files.length}</button>
 <dialog ref={dialog} className="invite-dialog" aria-labelledby={heading}><div className="invite-dialog-heading"><h2 id={heading}>Allegati · {title}</h2><button type="button" onClick={()=>dialog.current?.close()}>Chiudi</button></div>
 {mode==="correct"&&<p>La rimozione apre una rettifica da salvare.</p>}{mode==="editor"&&<p>Salva il rapporto aperto per confermare le rimozioni.</p>}
 <ul className="report-file-list">{files.map(f=><li key={f.file_id}><a download href={base+"/allegati/"+report+"/"+f.file_id}>{f.filename}</a>{mode!=="view"&&<button type="button" className="report-file-remove" disabled={pending} aria-label={"Rimuovi "+f.filename} title={"Rimuovi "+f.filename} onClick={()=>remove(f)}><UiIcon name="delete"/></button>}</li>)}</ul>
 {error&&<p role="alert">{error}</p>}</dialog></>;
}
