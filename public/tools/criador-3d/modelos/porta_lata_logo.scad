// Porta-lata abaulado (estilo térmico), sem alça, com LOGO — modelo próprio do Multiferramenta 3D
// modo "ams":   logo embutido no copo, rente à superfície, cada cor numa peça (AMS). Pé em outra cor ("pe").
//               Peças: "corpo" · "pe" · "logo1", "logo2", "logo3"
// modo "placa": sem AMS. Copo numa cor só + placa do logo impressa deitada (cada cor numa altura) pra colar.
//               Peças: "corpo" · "placa" · "cor1", "cor2", "cor3"
modo = "ams";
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
prof_logo = 0.8;           // AMS: profundidade do logo embutido
logo_atras = false;        // AMS: repetir o logo atrás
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

// ---------- modo AMS: logo embutido, enrolado na curva do copo ----------
zc = friso + (H - friso) / 2;
RL = rx(zc);
FATIA = 1.0;
module miolo() rotate_extrude() polygon(concat([[0, -1]], [for (z = [-1 : 2 : H + 1]) [rx(z) - prof_logo, z]], [[0, H + 1]]));
module enrolado(i) for (lado = logo_atras ? [0, 180] : [0]) rotate([0, 0, lado])
  for (x0 = [-W / 2 - 1 : FATIA : W / 2 + 1]) let (xc = x0 + FATIA / 2)
    rotate([0, 0, xc / RL * 180 / PI]) translate([0, 0, zc]) rotate([90, 0, 0])
      linear_extrude(RL + 10) translate([-xc, 0])
        intersection() { cor2d(i); translate([x0 - 0.01, -500]) square([FATIA + 0.02, 1000]); }
module embutido(i) if (i <= ncores) intersection() { difference() { copo(); miolo(); } enrolado(i); }
module logos() for (i = [1 : ncores]) embutido(i);
module pe() intersection() { copo(); translate([0, 0, -1]) cylinder(r = R + barriga + 5, h = friso + 1); }

if (modo == "ams") {
  if (parte == "corpo") difference() { copo(); if (friso > 0) pe(); logos(); }
  else if (parte == "pe") { if (friso > 0) difference() { pe(); logos(); } }
  else if (parte == "logo1") embutido(1);
  else if (parte == "logo2") embutido(2);
  else if (parte == "logo3") embutido(3);
}
else if (parte == "corpo") copo();
else if (parte == "placa") linear_extrude(placa_esp) placa2d();
else if (parte == "cor1") cor3d(1);
else if (parte == "cor2") cor3d(2);
else if (parte == "cor3") cor3d(3);
