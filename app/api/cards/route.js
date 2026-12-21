import { NextResponse } from 'next/server';
import { requireUser,actorName } from '../../../lib/auth.js';
import { previewCards,issueCards } from '../../../lib/cards.js';

export async function GET(request){
  try{
    await requireUser(['tpa']);
    const params=new URL(request.url).searchParams;
    const preview=await previewCards(params.get('entity'),params.get('scope')||'ready');
    return NextResponse.json({ok:true,preview},{headers:{'Cache-Control':'no-store'}});
  }catch(e){return NextResponse.json({ok:false,error:e.message},{status:e.status||400});}
}
export async function POST(request){
  try{
    const user=await requireUser(['tpa']);
    const body=await request.json();
    const result=await issueCards(body.entityId,body.token,actorName(user),body.scope||'ready');
    return NextResponse.json({ok:true,result});
  }catch(e){return NextResponse.json({ok:false,error:e.message},{status:e.status||400});}
}
