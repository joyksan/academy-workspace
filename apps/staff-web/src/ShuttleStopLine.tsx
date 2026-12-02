export function ShuttleStopLine({stops,selected,onSelect}:{stops:{id:string;label:string}[];selected?:string;onSelect?:(id:string)=>void}) {
  return <ol className="shuttle-stop-line" aria-label="정류장 순서">
    {stops.map((stop,index)=><li key={stop.id}><span className="shuttle-stop-index" aria-hidden="true">{index+1}</span>
      {onSelect?<button type="button" className="button shuttle-stop-button" aria-pressed={selected===stop.id}
        onClick={()=>onSelect(stop.id)}>{stop.label}</button>:<span>{stop.label}</span>}</li>)}
  </ol>;
}
