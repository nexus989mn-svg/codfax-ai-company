-- Equipe com nomes de pessoas: chamadas por voz. A área continua em department.
set local search_path = codfax, public;
update agents a set name = n.name from (values ('luna','Luna'),('growth-scout','Camila'),('sdr','Rafael'),('sales','Renata'),('marketing','Sofia'),('agent-builder','Lucas'),('landing-studio','Valentina'),('engineering','Pedro'),('automation','Bruno'),('success','Larissa'),('finance','Gustavo'),('qa','Diana')) as n(slug,name) where a.slug = n.slug and a.is_system;
