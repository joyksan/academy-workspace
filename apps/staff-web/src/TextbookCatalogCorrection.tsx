import { useRef, useState } from 'react';
import { normalizeTextbookIsbn, type TextbookCatalogDetail, type TextbookSource } from '../shared/textbook-stock';
import { DialogLayer, Modal } from './ui';
import { StaffCalendar } from './StaffCalendar';
import { StaffSelect } from './StaffSelect';
import { useProtectedDraft } from './useProtectedDraft';
import { useStaffCommand } from './useStaffCommand';

type CatalogProps={book:TextbookCatalogDetail;base:string;saved:()=>void};

export function TextbookCatalogCorrection({book,base,saved}:CatalogProps){
  const trigger=useRef<HTMLButtonElement>(null);
  const [editing,setEditing]=useState<TextbookCatalogDetail|null>(null);
  function close(){
    setEditing(null);
    requestAnimationFrame(()=>trigger.current?.focus({preventScroll:true}));
  }
  return <>
    <button type="button" className="button" ref={trigger} aria-haspopup="dialog" onClick={()=>setEditing(book)}>교재 정보 정정</button>
    {book.metadataReason&&<p>최근 정정 사유 · {book.metadataReason}</p>}
    <DialogLayer value={editing}>
      {item=><Correction book={item} base={base} saved={()=>{close();saved();}} close={close}/>}
    </DialogLayer>
  </>;
}

function Correction({book,base,saved,close}:CatalogProps&{close:()=>void}){
  const command=useStaffCommand(()=>{});
  const {draft,set,requestLeave,confirmation,captureField,retry,leaving}=useProtectedDraft({
    kind:book.sourceKind,publisher:book.publisher??'',isbn:book.isbn??'',day:book.revisionDay??'',reason:'',
  },command.busy,command.uncertain,'교재 정보');
  const isPublished=draft.kind==='published', isAcademy=draft.kind==='academy';
  const isbn=draft.kind==='unclassified'?'':draft.isbn.trim();
  const publisher=isPublished?draft.publisher.trim():'', day=isAcademy?draft.day:'';
  const validIsbn=!isbn||!!normalizeTextbookIsbn(isbn);
  const changed=draft.kind!==book.sourceKind||publisher!==(book.publisher??'')||
    (isbn?normalizeTextbookIsbn(isbn):null)!==book.isbn||day!==(book.revisionDay??'');
  const canSubmit=changed&&validIsbn&&(!isPublished||!!publisher)&&!!draft.reason.trim();
  const locked=command.uncertain||command.busy;
  function submit(){
    if(!canSubmit)return;
    void command.run(base+'catalog/'+book.id+'/metadata/',{
      expected:book.metadataVersion,sourceKind:draft.kind,
      ...(isPublished?{publisher,isbn}:isAcademy?{revisionDay:day,isbn}:{}),reason:draft.reason,
    },true,()=>{leaving.current=true;saved();});
  }
  return <Modal title="교재 정보 정정" closePlacement="header" onClose={()=>requestLeave(close)}>
    <p>{book.title} · {book.sku} · {book.edition}</p>
    <form className="desk-compact-form" onFocus={captureField} onSubmit={e=>{e.preventDefault();submit();}}>
      <div className="staff-field"><span>교재 구분</span><StaffSelect name="book-metadata-source" label="교재 구분"
        value={draft.kind} disabled={locked} onChange={kind=>set({...draft,kind:kind as TextbookSource})} options={[
          {value:'unclassified',label:'미분류'},{value:'academy',label:'학원 자체 교재'},{value:'published',label:'시중 교재'},
        ]}/></div>
      {isPublished&&<label className="staff-field">출판사<input value={draft.publisher} disabled={locked} maxLength={160}
        onChange={e=>set({...draft,publisher:e.target.value})}/></label>}
      {isAcademy&&<div className="staff-field"><span>개정일 (선택)</span><StaffCalendar label="개정일" value={draft.day}
        emptyLabel="개정일 선택" disabled={locked} onChange={day=>set({...draft,day})}/>
        {draft.day&&<button type="button" className="button" disabled={locked} onClick={()=>set({...draft,day:''})}>개정일 지우기</button>}</div>}
      {(isPublished||isAcademy)&&<label className="staff-field">ISBN (선택)<input value={draft.isbn} disabled={locked} maxLength={35}
        aria-invalid={!validIsbn} onChange={e=>set({...draft,isbn:e.target.value})}/></label>}
      {!validIsbn&&<p>올바른 ISBN-10 또는 ISBN-13을 입력하세요.</p>}
      <label className="staff-field">정정 사유<input value={draft.reason} disabled={locked} maxLength={200}
        onChange={e=>set({...draft,reason:e.target.value})}/></label>
      {command.error&&<p role="alert">{command.error}</p>}
      <div className="desk-actions"><button className="button" type="button" disabled={command.busy} onClick={()=>requestLeave(close)}>취소</button>
        {command.uncertain?<button className="primary" type="button" ref={retry} disabled={command.busy} onClick={submit}>같은 요청으로 재확인</button>
          :<button className="primary" type="submit" disabled={locked||!canSubmit}>정정 저장</button>}</div>
    </form>
    {confirmation}
  </Modal>;
}
