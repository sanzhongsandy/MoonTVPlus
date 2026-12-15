// A completed final episode is no longer a resume item. Do not remove live streams,
// unknown durations, or a series with unwatched episodes.
export const RESUME_COMPLETION_RATIO = 0.95;
type ResumeProgress = {
  play_time:number; total_time:number; index:number; total_episodes:number;
  origin?:'vod'|'live'; new_episodes?:number;
};
export function hasReachedCredits(current:number,duration:number):boolean {
  return Number.isFinite(current)&&Number.isFinite(duration)&&duration>0&&current>=duration*RESUME_COMPLETION_RATIO;
}
export function isFinishedPlayRecord(record:ResumeProgress):boolean {
  return Boolean(record&&record.origin!=='live'&&
    Number.isInteger(record.total_episodes)&&record.total_episodes>=1&&
    Number.isInteger(record.index)&&record.index===record.total_episodes&&
    !(Number(record.new_episodes)>0)&&hasReachedCredits(record.play_time,record.total_time));
}
export function filterUnfinishedPlayRecords<T extends ResumeProgress>(records:Record<string,T>):Record<string,T>{
  const result:Record<string,T>={};
  for(const key of Object.keys(records||{})){
    if(!isFinishedPlayRecord(records[key]))result[key]=records[key];
  }
  return result;
}
