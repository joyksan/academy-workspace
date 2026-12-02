import { useRef, type FocusEvent, type FormEvent } from 'react';
import { useProtectedDraft } from './useProtectedDraft';

const empty={edited:false};
export function useNativeFormDraft(busy:boolean,uncertain:boolean,subject:string){
  const form=useRef<HTMLFormElement>(null);
  const guard=useProtectedDraft(empty,busy,uncertain,subject);
  function capture(event:FocusEvent<HTMLFormElement>){guard.captureField(event);}
  function changed(event?:FormEvent<HTMLFormElement>){
    const target=event?.target;
    if(!target||target instanceof HTMLInputElement||target instanceof HTMLTextAreaElement){
      guard.set({edited:true});
    }
  }
  function reset(){
    form.current?.reset();
    guard.set(empty);
  }
  function move(next:()=>void){
    guard.requestLeave(()=>{reset();next();});
  }
  function complete(done:()=>void){guard.leaving.current=true;done();}
  return {form,capture,changed,reset,move,complete,confirmation:guard.confirmation};
}
