import TeacherApp from './teacher';
export const dynamic='force-dynamic';
export default function Home(){return <TeacherApp enableAuthoring={process.env.PF_WEB_AUTHORING_ENABLED==='true'}/>;}
