import ParticipantApp from './participant';

export const dynamic='force-dynamic';
export default function JoinPage(){
  // Public transport origin only, never a secret. Blank means same-origin
  // /socket.io/ routed by the deployment reverse proxy to Fastify.
  return <ParticipantApp socketOrigin={process.env.PF_SOCKET_ORIGIN??''}/>;
}
