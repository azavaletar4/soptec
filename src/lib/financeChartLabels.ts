/** Presentation only: leave enough horizontal space for monetary labels. */
export function barLabelsFit(width:number,categories:number,series:number){
 return width>=440&&categories>0&&series>0&&(width-80)/(categories*series)>=110;
}
