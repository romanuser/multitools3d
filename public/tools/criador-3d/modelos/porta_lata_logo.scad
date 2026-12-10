// Porta-lata abaulado (estilo térmico), sem alça, com PLACA DO LOGO separada — modelo próprio do Multiferramenta 3D
// Sem AMS: o copo sai numa cor só (pé em outra cor = 1 troca de filamento na altura do friso) e a placa
// do logo é impressa deitada, com cada cor do logo numa altura (troca de filamento por camada), e colada no copo.
// Peças: "corpo" (copo) · "placa" (fundo da placa) · "cor1", "cor2", "cor3" (cores do logo, em degraus de altura)
diametro_lata = 66.2;      // diâmetro da lata
altura = 104;              // altura do porta-lata
folga = 0.5;               // folga de cada lado
parede = 3.2;              // parede na boca e no pé
barriga = 1.2;             // quanto o copo "abaula" no meio (mm a mais no raio)
fundo = 2.0;
raio_pe = 3.0;             // arredondado do pé
friso = 16;                // friso marcando o pé (altura da troca de filamento; 0 = sem friso)
// placa do logo
logo_largura = 46;         // largura do logo (o desenho)
formato = "contorno";      // contorno (segue o logo) | oval | redondo | retangulo
borda = 2;                 // margem da placa em volta do logo
placa_esp = 1.0;           // espessura da placa (fina pra curvar no copo)
relevo = 0.6;              // altura de cada cor do logo acima da anterior
r1 = []; r2 = []; r3 = []; silhueta = [];
lw = 60; lh = 60; ncores = 1;
parte = "corpo";
$fn = 160;

Ri = diametro_lata / 2 + folga;
R = Ri + parede;
H = altura;
function rx(z) = R + barriga * sin(180 * max(0, min(1, z / H)));     // raio de fora em cada altura

// perfil (raio × altura) girado em volta do eixo
function perfil() = let (
  wt = rx(H) - Ri, zt = H - wt / 2, ct = (Ri + rx(H)) / 2,
  xb = rx(0) - raio_pe, zb = raio_pe,
  pe = [for (a = [-45 : 5 : 0]) [xb + raio_pe * cos(a), zb + raio_pe * sin(a)]],
  pe0 = [pe[0][0] - pe[0][1], 0],                                     // 45° até o chão (imprime sem suporte)
  lado = [for (z = [raio_pe + 1 : 2 : zt - 0.5]) [rx(z), z]],
  boca = [for (a = [0 : 10 : 180]) [ct + wt / 2 * cos(a), zt + wt / 2 * sin(a)]]
) concat([[0, 0], pe0], pe, lado, boca, [[Ri, fundo + 1], [Ri - 1, fundo], [0, fundo]]);

module copo() difference() {
  rotate_extrude() polygon(perfil());
  // friso em V no pé: marca onde trocar o filamento e esconde a emenda das cores
  if (friso > 0) translate([0, 0, friso]) rotate_extrude() translate([rx(friso), 0]) rotate(45) square(1.0, center = true);
}

// --- placa do logo (deitada) ---
k = min(logo_largura / lw, (H - friso - 18) / lh);   // não passa da altura livre do copo
module poligonos(ps) for (p = ps) polygon(points = p[0], paths = p[1]);
module limpa() offset(r = 0.2) offset(r = -0.2) children();
module centro() scale([k, k]) children();   // o vetorizador já entrega o logo centrado na origem
module reg2d(i) limpa() centro() poligonos(i == 1 ? r1 : i == 2 ? r2 : r3);
module cor2d(i) difference() { reg2d(i); if (i > 1) reg2d(1); if (i > 2) reg2d(2); }
W = lw * k; Hl = lh * k;
module placa2d() {
  // oval/redondo passam pelos cantos do logo (senão cortam o que está nas pontas)
  if (formato == "oval") scale([W / 2 * 1.42 + borda, Hl / 2 * 1.42 + borda]) circle(1, $fn = 120);
  else if (formato == "redondo") circle(d = norm([W, Hl]) + 2 * borda, $fn = 120);
  else if (formato == "retangulo") offset(r = 3) offset(delta = borda - 3) square([W, Hl], center = true);
  else if (len(silhueta) > 0) offset(r = borda) centro() poligonos(silhueta);
  else offset(r = borda) union() { reg2d(1); reg2d(2); reg2d(3); };
}
// cada cor é uma faixa de altura (uma cor por camada = dá pra imprimir trocando o filamento à mão):
// faixa i = tudo do logo que tem cor ≥ i. Vista de cima, cada pedaço mostra a sua cor (o topo dele).
module cor3d(i) if (i <= ncores) translate([0, 0, placa_esp + relevo * (i - 1)]) linear_extrude(relevo)
  intersection() { union() for (j = [i : ncores]) cor2d(j); offset(delta = -0.01) placa2d(); }

if (parte == "corpo") copo();
else if (parte == "placa") linear_extrude(placa_esp) placa2d();
else if (parte == "cor1") cor3d(1);
else if (parte == "cor2") cor3d(2);
else if (parte == "cor3") cor3d(3);
