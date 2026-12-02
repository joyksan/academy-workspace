import { seoulDay } from '../shared/school';
import { ShuttleDispatchWork } from './ShuttleDispatchWork';
import { ShuttleCrewWork } from './ShuttleCrewWork';
import { PageHeading } from './PageHeading';
import { StaffCalendar } from './StaffCalendar';
import type { Route } from './navigation';

export function ShuttlePage({prefix,version,route,go,operator}:{
  prefix:string;version:string;route:Route;go:(route:Route,options?:{edit?:boolean})=>void;operator:boolean;
}) {
  const day=route.day||seoulDay();
  return <div className="school-page sheet-page shuttle-page">
    <PageHeading title="셔틀 운행">
      <StaffCalendar label="운행일" value={day} emptyLabel="운행일 선택"
        onChange={picked=>{if(picked!==day)go({...route,day:picked},{edit:true});}}/>
    </PageHeading>
    <div className="shuttle-page-content">
      {operator&&<ShuttleDispatchWork key={'desk/'+day} {...{prefix,version,day}}/>}
      <ShuttleCrewWork key={'crew/'+day} {...{prefix,version,day}} showEmpty={!operator}/>
    </div>
  </div>;
}
