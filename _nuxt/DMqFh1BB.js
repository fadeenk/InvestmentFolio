const t=Array.from({length:8},(r,a)=>`var(--chart-${a})`),y={year:"yyyy",month:"MMM 'yy",day:"MMM dd",hour:"HH:mm"};function n(r){return`var(--chart-${r%t.length})`}export{t as C,y as D,n as c};
