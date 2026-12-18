// 年包正文及公告始终由 runtime 的唯一年度数据源提供。地区键不向上回退。
export async function loadYearPack(country,region,year,read) {
  const missing = {available:false,country,region,year,reason:'REGION_PACK_UNKNOWN'}
  if (!/^[A-Z]{2}$/.test(country)||region!==null&&!/^[A-Za-z0-9-]{1,32}$/.test(region))return missing
  const row=await read(country,region,year)
  if(row?.country!==country||row?.region!==region) {
    if(country!=='CN'||region!==null||row?.country!==undefined||row?.region!==undefined)return missing
  }
  if(!row?.available||row.year!==year||!row.calendar_version||!row.source)return {...missing,reason:row?.reason||'HOLIDAY_YEAR_UNKNOWN'}
  return {...row,country,region}
}
