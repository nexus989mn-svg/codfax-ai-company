/* Pedidos que só abrem uma tela: reconhecidos pela frase inteira, sem gastar IA. "Reúna os agentes para criar um site" continua sendo ordem. */
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\b(oi|ola|ei|luna|por favor|agora|ai|pra mim|para mim|aqui)\b/g, ' ').replace(/\s+/g, ' ').trim();
const TEAM = /^(?:pode |quero |vamos |preciso )?(?:reun[a-z]*|junt[a-z]*|cham[a-z]*|convoc[a-z]*) (?:todos |todo |toda )?(?:os |o |a |as |meus |minha |nossa )?(?:agentes|equipe|time|pessoal|ias|galera)$|^(?:(?:abr[a-z]*|comec[a-z]*|inici[a-z]*|faz[a-z]*|faca|quero|vamos fazer) )?(?:a |uma )?reuniao (?:da|com a|com o|do|com os|dos) (?:agentes|equipe|time|pessoal)$/;
const OFFICE = /^(?:pode |quero |vamos )?(?:abr[a-z]*|mostr[a-z]*|ver) (?:o |a |me o )?(?:escritorio|local deles|sala deles|local dos agentes|sala dos agentes|painel|codfax)$/;
// Frases do dia a dia: "abre o escritório e reúne o povo pra reunião", "chama todo mundo pra reunião".
const GRUPO = '(?:agentes|equipe|time|pessoal|ias|galera|povo|todo mundo|todos|turma)';
const simples = (t: string) => t.replace(/\b(?:abr[a-z]*|mostr[a-z]*|entr[a-z]*|vai|va) (?:no |o |a |pro |para o )?(?:escritorio|codfax|app)\b( e)?/g, ' ').replace(/\b(?:pra|para|pa) (?:a |uma )?reuniao\b/g, ' reuniao ').replace(/\b(?:o|a|os|as|todo o|toda a)\b/g, ' ').replace(/\s+/g, ' ').trim();
const TEAM2 = new RegExp(`^(?:pode |quero |vamos |preciso )?(?:(?:reun|junt|cham|convoc|traz|tras)[a-z]* (?:todos |todo )?${GRUPO}(?: reuniao)?|(?:(?:abr|comec|inici|faz|marc)[a-z]* )?(?:uma )?reuniao(?: (?:com|da|do|dos|das) ${GRUPO})?|(?:reun|junt|cham|convoc)[a-z]* reuniao)$`);
export const opens = (text: string): 'team' | 'office' | null => {
  const t = norm(text); if (TEAM.test(t)) return 'team'; if (OFFICE.test(t)) return 'office';
  const r = simples(t); if (r && TEAM2.test(r)) return 'team'; if (!r && /escritorio|codfax/.test(t)) return 'office'; return null;
};
