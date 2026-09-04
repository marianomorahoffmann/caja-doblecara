# Caja Doblecara — Lista de cambios

Resultado de la revisión de la app completa. Cada punto trae su estado y,
donde hizo falta, el porqué de la decisión — para no volver a discutir lo ya
decidido.

**Estados:** `HECHO` ya está en el código · `ACORDADO` se hace ·
`FUTURO` se hace pero no ahora · `DESCARTADO` se evaluó y no va ·
`ABIERTO` falta decidir.

---

## A · Salida de datos

### A1 — Eliminar el ZIP y los CSV `HECHO`

El informe PDF los deja obsoletos. Se va `js/zip.js` completo (138 líneas) y
la sección de reporte de `js/exportar.js` (~200 líneas). Los botones "Datos
(.zip)" desaparecen de los tres lugares donde hoy aparecen: el cierre, la
lista de eventos y el detalle.

**Sobrevive** el respaldo `.json`, que es otra cosa: no es un reporte para
leer, es la copia que salva el evento si el notebook se muere.

Quedan tres caminos de salida con un criterio nítido: **PDF para leer, JSON
para no perder, y nada más.**

---

## B · Interfaz: menos texto, más señal

La regla que gobierna todo este bloque:

> El texto que explica **cómo funciona** la app se escribe una vez y va a la
> documentación. El texto que dice **qué está pasando ahora** se queda en
> pantalla.

El texto es lo que se escribe cuando la disposición no está haciendo el
trabajo. Una tabla bien titulada, un icono y un color por banda explican más
rápido que un párrafo, y no hay que volver a leerlos en cada evento.

### B1 — Sacar 18 párrafos, recortar 9 `HECHO`

De los 38 párrafos explicativos (27 de clase `ayuda`, 11 `muted`):
**18 se van enteros, 9 se recortan, 11 se quedan** porque son estado dinámico
y no prosa. Inventario completo en el apéndice.

Dos hallazgos del inventario:

- `vista-eventos.js:134` repite palabra por palabra lo que dice la pantalla
  siguiente en `vista-apertura.js:66`.
- La explicación de la comisión está escrita casi idéntica dos veces
  (`vista-datos.js:161` y `vista-eventos.js:311`).
- Cuatro de los 18 son redundantes con un chip que ya está en pantalla dos
  líneas más arriba.

Dos cosas que aparecieron al aplicarlo:

- Dos entradas de "se van enteros" eran en realidad recortes —su columna
  decía qué quedaba— y se aplicaron como tales: `vista-cierre.js:161`
  ("Incluidas las que estén en cero") y `vista-eventos.js:117`.
- Sin el párrafo, las tarjetas *Instalar la aplicación* y *Abrir un
  evento* quedaban con el título repitiendo palabra por palabra el texto
  de su único botón. Se fue el título.

### B2 — Color: seis tonos, solo para bandas `HECHO`

**Principio: tono para identificar, intensidad para alertar.** Muchos tonos a
baja saturación no compiten con un rojo pleno.

Una sola familia recibe tono propio: **las bandas**. Si los medios de pago y
los tipos de producto también tuvieran color, la caja sería un arcoíris y
"color = banda" dejaría de significar nada.

```css
--banda-1: #6BC7B8;  /* turquesa (170°) */
--banda-2: #D685BB;  /* magenta  (320°) */
--banda-3: #B6CB76;  /* lima     ( 75°) */
--banda-4: #81A6DA;  /* azul     (215°) */
--banda-5: #D8A879;  /* durazno  ( 30°) */
--banda-6: #B390D5;  /* violeta  (270°) */
```

Seis y no ocho: con ocho la separación cae a 21° y el ojo no los distingue.

La primera versión encerró los seis en el arco 185°–330°, para no acercarse al
verde, al ámbar ni al rojo. Salieron seis fríos a ~29° uno de otro, y el
índigo, el violeta y el magenta se confundían entre sí — justo lo que un color
de identidad no puede hacer. **Lo que separa un tono de banda de una alarma no
es el ángulo sino la saturación**: estos van al 45-55% y los estados son
plenos. Así que la única restricción son tres zonas prohibidas de ±15° sobre
cada estado, y con el resto del círculo libre la separación mínima sube a 45°.

El **orden** de los tokens tampoco es libre: como se reparten por orden de
creación y una tocata típica tiene tres o cuatro bandas, los primeros cuatro
son los más lejanos entre sí (115° o más). Si algún día tocan siete, se agrega
un token antes de aceptar que la séptima repita el primero.

Dos tokens más, para chips direccionales que no son alarmas:

```css
--ok-dim:    #6ea882;  /* chip ALTA en la bitácora */
--error-dim: #c98080;  /* chip BAJA                */
```

Las clases `chip-mov-{tipo}` ya existen en `css/app.css` sin color asignado.

**Hay que reescribir la máxima de `css/tokens.css` y `CLAUDE.md`**, que hoy
dice que el color se reserva únicamente para estados. Pasa a ser: tono libre
para identidad, saturación alta reservada para estados.

Dos cosas que aparecieron al aplicarlo:

- **Qué tono le toca a cada banda** no estaba decidido. Se reparten por
  **orden de creación** (`bandas.tonosPorNombre`) y no por la posición en
  pantalla: las pantallas ordenan por nombre o por lo vendido, y esos
  órdenes cambian solos. Con la séptima banda, el tono vuelve al primero.
- El chip BAJA **nunca se vio del color que decía tener**: `.chip` define el
  gris de todos los chips y está más abajo en `app.css`, así que con una
  sola clase le ganaba por orden. Va con doble clase.

### B3 — Iconos por tipo de producto `HECHO`

`Product.type` ya existe en el modelo y hoy se fija siempre en `'OTHER'`
(`js/productos.js:92`). **No hace falta migración**: un selector visual en el
formulario de producto, y el icono aparece en la caja, en el inventario y en
el informe.

Valores y etiquetas, siguiendo el patrón de `ventas.js` (`{ valor, etiqueta }`):

| Valor | Etiqueta |
|---|---|
| `POLERA` | Polera |
| `CD` | CD |
| `VINILO` | Vinilo |
| `CASSETTE` | Cassette |
| `POSTER` | Afiche |
| `STICKER` | Sticker |
| `FANZINE` | Fanzine |
| `OTHER` | Otro |

Iconos en SVG inline, sin archivos externos ni fuentes de iconos, por la regla
de cero dependencias.

*Nota al pie:* el enum de `pagina_merch` solo acepta `POLERA`/`CD`/`OTHER`.
Se extenderá allá eventualmente; **no es una dependencia** — la caja es
offline y no hay sincronización viva.

Dos cosas que aparecieron al aplicarlo:

- Para que el icono llegue al **informe** hizo falta guardar el tipo como
  snapshot en cada `SaleItem`, junto al nombre del producto y su precio: si
  un producto se reclasifica después, el informe tiene que seguir mostrando
  lo que se vendió. Las ventas anteriores quedan sin tipo y no dibujan
  icono, en vez de inventarles una caja de "Otro".
- El CD quedó como **estuche cuadrado** y el vinilo como disco pelado. A
  16 px dos discos concéntricos son el mismo dibujo: lo que se distingue de
  lejos es la silueta, no el detalle interno.

### B4 — Ordenar las bandas por volumen en la caja `HECHO`

Las que más venden arriba. Combina bien con el color: la banda que más vende
siempre arriba y siempre del mismo tono, y se ubica sin leer.

**Decidido: congelado al abrir** (`Shift.bandOrder`). La memoria muscular se
arma en los primeros veinte minutos, y un producto que se mueve bajo el dedo
es un click errado.

Dos cosas que aparecieron al aplicarlo:

- Se cuenta por **unidades** y no por dinero: lo que decide qué conviene tener
  a mano es cuántas veces hay que tocar esa banda, no cuánto sale lo suyo.
- Guarda **ids** y no nombres, para que renombrar una banda no le cambie el
  puesto. Las que no tienen historial —o se crearon durante el evento— caen
  al final, entre ellas por nombre.

### B5 — El diagnóstico se va a Configuración `HECHO`

Los seis chequeos se conservan tal cual — **no se achican**. Lo que se va es
el botón permanente y el panel desplegable del encabezado (`index.html:81-85`
y `115-130`). El semáforo deja de ocupar la barra superior en la pantalla
donde el alto vertical importa.

Lo que apareció al aplicarlo:

- El diagnóstico se **mira** en Configuración pero se **corre** al arrancar,
  porque uno de los chequeos es el que registra el service worker: si
  esperara a que alguien abra el panel, el modo offline no se encendería
  nunca. Por eso los chequeos se fueron a `js/diagnostico.js` y el registro
  del service worker se quedó en `app.js` (que también maneja el aviso de
  versión nueva) y llega como dependencia — memoizado, o cada apertura del
  panel engancharía otro listener y el aviso saldría duplicado.
- Sin semáforo, un **error** no tenía dónde aparecer: el router lo usaba
  para avisar que una pantalla no cargó, y el arranque para avisar que
  falló. Va a una franja arriba de todo, que aparece solo cuando pasa algo.
  Las advertencias no: se leen en el panel, que es donde se resuelven.
- El botón "Instalar aplicación" viajó con el diagnóstico, que es de donde
  colgaba. La oferta principal sigue en la vista de Eventos.
- El encabezado **no bajó de alto**: lo que lo define es el lockup, no la
  píldora. Lo que se ganó es que la barra superior dejó de tener un cartel
  que casi siempre dice "todo bien".

### B6 — Repaso visual de toda la app `HECHO`

Sacar texto deja huecos: una tarjeta pensada para un párrafo y un botón se
queda con el botón solo, y lo que era una explicación pasa a ser aire. Repaso
pantalla por pantalla, con la app corriendo, después de aplicar A, B y C.

Lo que apareció:

- **Un botón invisible.** El relleno de `.btn` (`--surface-alt`) es el mismo
  color que su borde (`--border`): sobre una tarjeta se lee, pero apoyado en
  un panel de ese tono —el formulario de anulación— el botón desaparecía
  entero y quedaba como texto suelto. *Transferencia* y *Cancelar* no
  parecían botones. El borde pasa a `--border-soft`: un botón no puede
  depender de lo que tenga detrás.
- **Una línea de cálculo no sirve para pedir un dato.** `.linea-calculo`
  manda el número al extremo opuesto de la tarjeta, que es lo correcto para
  un resultado; usada en la apertura y en el cierre dejaba la etiqueta y su
  casilla a media pantalla de distancia. Y en la apertura quedaba al lado de
  la tarjeta del nombre, que sí es un campo: dos tarjetas hermanas con dos
  maquetas distintas. Las dos pasan a `campo`.
- **El "Recibí" de la caja** tenía maqueta propia mientras el pago mixto, dos
  líneas más arriba, ya tenía la buena. Ahora comparten `.fila-monto`.
- **La tarjeta de "Abrir un evento"** se quedó sin su párrafo (B1) y era un
  recuadro grande con un botón chico en una esquina. Se va la tarjeta: el
  botón, ancho completo, es la acción principal de la pantalla.
- **El total de cada evento y el chevron** se leían escalonados: el monto
  estaba al final de la primera línea y el chevron centrado entre las dos.
  El monto pasa a ser su propia columna.
- **Los chips de anulación** vivían pegados al monto, adentro de la fila. En
  el detalle de un evento —que no tiene botón *Anular*— la columna derecha
  quedaba vacía con los chips flotando por la mitad. Ahora a la derecha va
  una sola cosa: el estado, o la acción.
- **"Ventas del evento" dos veces** en la misma pantalla, como título de la
  página y de la tarjeta. La tarjeta pasa a *Registro de ventas*.
- **`1 devolución(es)`, `1 venta(s) registrada(s)`.** El paréntesis-plural,
  además de feo, era el único lugar de la app que lo usaba: el chip de al
  lado ya decía "1 venta" bien.
- **Los conteos del panel** se apiñaban a la izquierda porque cada columna
  medía lo que su texto ("Líneas vendidas" contra "Tallas"). Grilla, y los
  números caen alineados.
- **La franja de error** era más discreta que el aviso de versión nueva que
  tiene al lado, y desde B5 es el único lugar donde un error se anuncia.
- **El formulario de anulación**, en un segundo repaso. Reemplazaba a la
  venta en la lista, así que la fila desaparecía justo cuando hay que
  mirarla —la hora y los medios son lo que confirma que es esa y no la de
  al lado— y quedaba solo el monto repetido en el título. Ahora cuelga
  debajo de su venta, sangrado, y el título ya no repite el monto. Los
  medios dejaron de estirarse (en el carrito ocupar todo el ancho está
  bien, en una tarjeta que cruza la pantalla cada botón medía media
  pantalla para decir "Efectivo"), y *Confirmar anulación* y *Cancelar*
  dejaron de ser dos botones del mismo porte: la jerarquía la da el
  tamaño, porque el color ya lo tiene tomado el rojo de "destructivo".
- **La lista de eventos**, que es la portada de la app y era su pantalla
  más pobre: un título, un botón y filas de dos renglones grises. Ahora
  cada fila arranca con la **fecha como bloque de calendario** —día grande,
  mes debajo—, que es la columna por la que uno busca un evento y estaba
  disuelta en la línea de abajo entre la hora y el número de ventas. El
  año solo aparece cuando no es el de hoy: escrito en todas las filas es
  lo que menos distingue una de otra, y ausente su presencia avisa que ese
  evento es de otra temporada.
  - **El descuadre del cierre entra en la fila** (`caja -$1.000`, en
    ámbar). Es lo que uno viene a buscar cuando repasa eventos viejos, y
    hasta ahora había que entrar a cada uno para enterarse. Sale de
    `Shift.difference`, que ya estaba cargado: no cuesta una consulta.
  - **La fila entera se enciende al pasar por encima**, en vez de teñirse
    el título: el objetivo del click es la fila.
  - El encabezado *Eventos anteriores* repetía el título de la pantalla y
    además mentía si había uno abierto. Pasa a **Historial**, con el
    contador de eventos en un chip, como el resto de los bloques.
- **La apertura, en una tarjeta y no en dos.** Eran dos recuadros de ancho
  completo con un campo cada uno, y no se parecían en nada: el del nombre
  con el input estirado de lado a lado, el del monto con una casilla de
  7rem perdida a la izquierda de un rectángulo vacío. En una fila, el
  nombre se come el sobrante y el monto se queda angosto. Las etiquetas
  cargan lo que decían los títulos, así que se fueron dos renglones más.
- **El conteo del cierre, un producto por renglón.** El nombre y sus
  casillas iban apilados: cuatro renglones por producto para pedir un
  número, tres cuartas partes de la tarjeta vacías a la derecha, y contar
  veinte productos era una pantalla y media. Ahora van en la misma fila,
  con las casillas alineadas en columna. La etiqueta de talla aparece solo
  cuando hay más de una: *Única* encima de su casilla no desambigua nada.
- **El efectivo contado va grande** (`.input-destacado`). Es EL número de
  esa pantalla y estaba pedido con la misma casilla de 7rem que un precio
  cualquiera, en un bloque de ancho completo casi vacío.
- **El porcentaje de comisión se alinea con los montos que modifica.** El
  bloque editable quedaba a la izquierda, con la casilla debajo de la
  palabra "Comisión" y a media tarjeta del número que cambia.
- **Las filas del registro de ventas se encienden enteras**, como las de
  eventos. Iluminar solo el chevron obligaba a descubrir que la fila abre.
- El contador de Configuración decía **Turnos**: es el nombre del modelo
  (calcado del esquema de la tienda), y era el único lugar donde asomaba
  en pantalla. Dice *Eventos*, como el resto de la app.

**Revisado y dejado como estaba:** el informe en PDF, el detalle de un
evento pasado, el panel de Configuración, el estado vacío de la lista de
eventos y el *Recibí* del vuelto —que ya usaba `.fila-monto` y cae en la
misma columna que el *Vuelto*—.

---

## C · El proceso del evento

### C1 — Rework de anulaciones y devoluciones `HECHO`

**El problema.** Un solo botón "Anular" asume siempre el mismo caso —el
cliente devolvió la mercadería y sale dinero del cajón— y obliga a llenar un
formulario de devolución que sume el total. Pero se lo usa para tres cosas
distintas: *se registró algo que nunca pasó* (doble click, tipeo), *la venta
ocurrió pero con un error*, y *el cliente devolvió de verdad*.

En el primer caso se declara una devolución de dinero que jamás salió del
cajón. La aritmética cuadra, pero el registro miente, y por eso el informe
final se lee raro: muestra una venta y una devolución donde no hubo ninguna
de las dos.

**La solución no es más funciones, es la pregunta correcta.** Un botón que
arranca preguntando **"¿qué pasó?"**:

- **Se registró por error** → no hay dinero que mover, el stock vuelve, la
  venta no entra en ningún total y queda aparte como corrección.
- **El cliente devolvió** → medio de devolución (sin tarjeta, como hoy), y
  aparece como devolución en el informe.

Es una decisión en lugar de un formulario, y es la decisión que ya se está
tomando en la cabeza antes de apretar.

Lo que apareció al aplicarlo:

- **El cambio de verdad no está en la pantalla sino en el arqueo.** Una venta
  registrada por error tenía que salir también del **cobrado**, no solo
  quedarse sin devolución: mientras siguiera sumando, el efectivo esperado
  incluía dinero que nadie entregó y al contar aparecía un faltante inventado.
  `resumenTurno` ahora separa las anuladas en `devueltas` y `correcciones`, y
  las correcciones quedan fuera de todos los totales — incluida la base de la
  comisión de tarjeta, porque ahí no se pasó ninguna tarjeta.
- **La tercera situación no necesitó una tercera opción.** "La venta ocurrió
  pero con un error" se resuelve con las dos que hay: se devuelve y se vuelve
  a cobrar bien. Una opción más habría vuelto a convertir la pregunta en un
  formulario.
- Las ventas anuladas antes de este cambio no tienen el campo, y **todas eran
  devoluciones** —era lo único que el formulario permitía—, así que la falta
  del dato se lee como devolución y ningún evento pasado cambia de número.
- El chip de la lista y del informe dice cuál de las dos fue (*Por error* /
  *Devuelta*), y la línea "Devuelto: …" aparece solo cuando hubo dinero.
- **El formulario de devolución quedó como el cobro de la caja**: los medios
  como toggle y *Dividir en varios medios* como enlace. Los dos montos
  siempre a la vista obligaban a tipear, en la operación normal, un número
  que la app ya sabía; los atajos "Todo en efectivo / Todo en transferencia"
  eran el parche de eso y se fueron, porque ahora son el modo por defecto.

### C2 — Confirmación al abrir el evento `HECHO`

Un resumen de lo que se está por congelar, no un "¿estás seguro?":

> Abrís con **$X** de efectivo inicial y **N unidades** en inventario.
> El efectivo inicial no se puede cambiar después.

Ese número de unidades es justo el que nadie revisa y el que después aparece
como descuadre. El nombre propuesto del evento (ver C3) también se ve acá
antes de confirmar.

Lo que apareció al aplicarlo:

- **Las unidades se cuentan al confirmar, no al cargar la pantalla.** El
  inventario de esa misma pantalla es editable: si el número saliera de la
  primera lectura, el resumen podría decir 25 mientras la foto que se congela
  dice 15. Se verificó corrigiendo el stock entre un intento y el otro.
- El aviso *"No se puede cambiar una vez abierto"* se fue de debajo del campo:
  ahora está en la confirmación, que es el momento en que importa. Antes del
  cambio habría quedado escrito dos veces.
- El error de validación se mudó al pie, con el botón. La pantalla mide varias
  veces el alto de la ventana —el inventario va en el medio—, así que un aviso
  en la cabecera le queda fuera de la vista a quien acaba de apretar Abrir.

### C3 — El título del evento nunca nulo `HECHO`

Hoy es opcional, y esa opcionalidad se paga con una rama en cada lectura:
`vista-eventos.js:158-161`, `vista-eventos.js:241,244` y `exportar.js:202`.

El campo llega **precargado** con un nombre por fecha ("Evento del 13 de
agosto") y editable. El dato nunca es nulo, las tres ramas desaparecen, y la
lista se lee mejor — hoy los eventos sin título muestran la fecha como
encabezado *y* como subtítulo.

Lo que apareció al aplicarlo:

- **El valor por defecto se calcula al leer, no se migra.** Una migración
  habría dejado el campo lleno en la base, pero restaurar un respaldo viejo
  escribe los almacenes tal cual y los nulos volverían — con las ramas ya
  borradas, esos eventos quedarían sin encabezado. `turnos.tituloDe` es el
  único lugar que conoce el valor por defecto, y las pantallas no vuelven a
  preguntar.
- `exportar.js:202` ya no existía: esa rama se fue con el ZIP en A1.
- El nombre propuesto también entra en la confirmación de C2, entre comillas
  angulares: sin ellas, "Abres Evento del 14 de agosto con $30.000…" se lee
  corrido.

### C4 — El evento fantasma `HECHO`

`js/turnos.js:110` abre un evento solo, con efectivo inicial en cero, si
alguien cobra sin evento abierto. Ese evento **nunca va a poder cuadrar**: el
efectivo inicial es inmutable a propósito.

Y es alcanzable: dos ventanas abiertas (o la PWA instalada más la pestaña del
navegador), se cierra el evento en una, la otra sigue mostrando la caja, y un
click en Cobrar crea el fantasma.

Pasa a fallar con un mensaje y llevar a Apertura. No es negarse a vender —son
dos clicks— y evita el único caso donde la app produce un dato que nace roto.

Lo que apareció al aplicarlo:

- **Lleva a Apertura con un botón, no saltando solo.** Un salto automático
  deja a alguien parado en otra pantalla sin saber por qué; el aviso dice qué
  pasó y el botón hace el viaje. Es el mismo click.
- **El carrito sobrevive**, que es lo que hace que esto no sea negarse a
  vender: al volver de la apertura la venta sigue armada y Cobrar la registra.
  Verificado reproduciendo el caso entero (carrito, cierre por detrás, Cobrar,
  abrir, cobrar de nuevo): no queda ningún evento de más y la venta entra una
  sola vez.
- `turnoActual()` se eliminó entera. Era la única función de la app que abría
  un evento sin que nadie lo pidiera.

### C5 — La comisión, solo por evento `HECHO` · superado en parte

> **Superado por C8.** Lo que C5 decidió sigue en pie —la comisión vive en el
> evento, `config` guarda solo el último valor usado—, pero su argumento
> central ("el porcentaje real siempre se sabe después") resultó ser falso, y
> con él se cae el *cuándo*: ya no se fotografía al cerrar sino que se declara
> al abrir. Ver C8.


Se **elimina el ajuste general** del panel de Configuración. La comisión vive
únicamente en el evento, y el campo llega precargado con el último valor
usado.

El porcentaje real siempre se sabe después, cuando llega la liquidación del
proveedor, así que un valor global nunca fue más que un default. `config` pasa
de guardar *"el ajuste"* a guardar *"lo último que usaste"*; `cerrarTurno`
sigue fotografiando el porcentaje al cerrar, igual que hoy.

Lo que apareció al aplicarlo:

- **Quien escribe el precargado es `turnos.fijarComisionTarjeta`**, después de
  guardar el evento y en ese orden: si se perdiera el precargado se vuelve a
  escribir, pero un evento sin su porcentaje deja el informe mintiendo.
- **`ajustes.recordarComision` recibe el valor ya normalizado.** Validar de
  nuevo ahí serían dos copias de la misma regla esperando a discrepar; el
  único lugar que valida es el que escribe la comisión del evento.
- El chip del bloque decía *Del ajuste general*, que ya no existe: ahora es
  **Último valor usado** frente a **Fijada para este evento**.
- **`config` fuera del respaldo deja de ser una deuda.** Antes había que
  reconfigurar el porcentaje en un equipo nuevo; ahora lo único que se pierde
  es el valor precargado del próximo evento, y el de cada evento cerrado viaja
  fotografiado adentro.

### C6 — Movimientos de efectivo `FUTURO` · prioridad baja

El efectivo esperado (`js/turnos.js:352`) es
`inicial + cobrado − devuelto`. No hay otro término: la app cree que del
cajón solo sale dinero por una devolución. Comprar hielo, pagarle a alguien o
traer sencillo desde otra caja aparece al cerrar como una diferencia sin
explicación, en la misma columna y del mismo color que un billete perdido.

Es la misma idea de la bitácora del catálogo —*que la diferencia se vea, no
que se pueda tapar*— aplicada al otro lado. Un registro con monto, dirección y
**motivo obligatorio**, y el arqueo lo muestra desglosado.

**Va como acción discreta en la vista de caja.** Almacén nuevo, `DB_VERSION` 5
(la 4 se la quedó la bandeja de salida de la sincronización).

### C7 — Reworkear precio y stock durante un evento `FUTURO`

Tres casos que hoy no tienen solución limpia:

1. **Precio amigo** — a esta persona le dejo el poster más barato.
2. **Promo** — dos CDs de $15.000 a $25.000 los dos.
3. **Liquidación** — fin de la tocata, hay que sacarse los afiches de encima.

**Son el mismo cambio en tres duraciones.** Los dos primeros duran una venta;
el tercero, el resto del evento. Y la app ya tiene los dos lugares: el carrito
(efímero) y el catálogo con su bitácora de PRECIO (permanente). El caso 3 ya
está implementado — lo que está roto es cómo se llega: hay que salir de la
caja, entrar a Inventario, buscar el producto y pasar por un formulario de
siete campos para cambiar un número.

**El gesto único:** tocar el precio del producto en la caja abre un panel que
pregunta lo único que falta saber.

```
Poster Doblecara        $8.000
Nuevo precio   [ 5.000 ]

○ Solo esta venta
● El resto del evento     Motivo [ liquidación de cierre ]
```

- *Solo esta venta* → cambia la línea del carrito, no toca el catálogo.
- *El resto del evento* → escribe el precio y deja la línea en la bitácora,
  con su "de 8.000 a 5.000" y su motivo.

**Para la promo**, la línea del carrito deja editar el precio unitario **o**
el total, y deriva el otro: `2 × [12.500] = [25.000]`. Escribís 25.000 y el
unitario se acomoda. Así la promo es un caso particular del precio amigo, no
un mecanismo aparte.

**El modelo ya lo soporta.** `SaleItem.unitPrice` es un snapshot de lo que se
cobró (`js/ventas.js:159`), no una referencia al precio del producto, y todo
lo que viene después lee de ahí. Lo único que bloquea es que `registrarVenta`
recalcula el precio desde la base (`js/ventas.js:144`) e ignora la pantalla.
**Sin migración.** Se agrega `listPrice` al `SaleItem` cuando difiere, para
que el informe pueda mostrar cuánto se resignó en descuentos.

**Y el Inventario se achica solo:** si el precio se cambia desde la caja, lo
único que queda para hacer ahí durante un evento es corregir stock y agregar
un producto. Montar el inventario en la apertura y tocarlo a mitad de evento
son dos tareas distintas y hoy son la misma pantalla con un flag
(`conRegistro`, `js/app.js:580`). Durante el evento: lista de solo lectura con
un "Corregir" por talla.

**Lo que NO se hace:** un motor de promociones. Definir qué combinaciones
aplican, qué pasa con tres unidades, qué pasa entre bandas distintas y quién
come el descuento en el reparto es la clase de función que se come el
proyecto. Dos clicks por venta alcanzan a la escala de una tocata.

**Falta decidir:** si el descuento "solo esta venta" puede aplicarse al total
del carrito ("llevate estos cuatro por 20 lucas") o alcanza con la línea. Lo
primero obliga a prorratear entre bandas, que es maquinaria nueva.

---

### C8 — La comisión se declara al abrir el evento `HECHO`

Pasa de escribirse **al cerrar** (y corregirse semanas después) a ser un campo
del formulario de apertura, al lado del efectivo inicial, precargado con el
último valor usado.

**Por qué se cae el diseño anterior.** C5 asumía que el porcentaje real llega
con la liquidación del proveedor, o sea *después* del evento. No es así: la
tasa es la misma durante meses y se sabe antes de la tocata. El supuesto era
falso y el costo era caro — cerrar un evento dejaba **una tarea pendiente**
(volver a corregir un número en unas semanas) que es fácil de olvidar, y el
informe ya mandado quedaba mal sin que nadie se enterara. Era el único cabo
suelto del proyecto.

**Las dos cifras van juntas y en la misma fila** porque son las únicas que se
deciden al montar la caja, antes de que exista una venta. Separarlas convertía
una en decisión y a la otra en un trámite que se saltea.

Lo que apareció al aplicarlo:

- **`cerrarTurno` no cambió una línea.** Ya tenía `turno.cardFeePct ?? última`,
  que ahora encuentra el valor puesto en la apertura. Lo que cambió es qué
  significa ese `??`: dejó de ser "respeta la corrección manual" y pasó a ser
  la **red para los eventos abiertos antes de este cambio**, que llegan con
  `cardFeePct` en null. Mismo `??` en `comisionDeTurno`, por lo mismo.
- **`fijarComisionTarjeta` sobrevive, pero cambia de estatus**: de paso normal
  a reparación, para cuando el número declarado resulta estar mal. El botón
  del detalle dice **Corregir** en vez de *Guardar para este evento*, y el chip
  **De este evento** en vez de *Fijada para este evento*.
- **Se descartó obligar a reabrir el evento para corregir.** Sería un solo
  mecanismo en vez de una excepción, pero reabrir descarta el conteo: habría
  que recontar la caja entera para cambiar un número que nunca estuvo en ella.
- **La validación no se duplicó.** La pantalla de apertura llama a
  `ajustes.normalizarComision`, la misma función que usa el que escribe la
  comisión. Dos copias de la misma regla terminan discrepando.
- **`abrirTurno` también llama a `ajustes.recordarComision`**, después de
  guardar el evento y en ese orden: si se perdiera el precargado se vuelve a
  escribir en la próxima apertura, pero un evento sin su porcentaje deja el
  informe mintiendo.

**Salió de la discusión de `SINCRONIZACION.md`** (§4.19), donde apareció como
el único caso en que un evento cerrado seguía cambiando —lo más incómodo de
sincronizar—. Pero **vale por sí solo**: se hizo aparte y antes que nada del
servidor, porque arregla la app aunque la sincronización nunca se construya.

---

## D · Limpieza interna

Sin efecto visible.

### D1 — Fusionar `vista-ventas.js` con el detalle de evento `HECHO`

Eran la misma pantalla con distintos bloques. Compartían las piezas, pero
cada vista elegía cuáles poner, en qué orden, y pedía sus datos por su
cuenta: sumar un bloque en una y olvidarlo en la otra era cuestión de
tiempo.

Ahora `piezas-evento.js` tiene también **cómo se arma la pantalla entera**:
`cargarEvento(turno)` trae todo lo que cualquiera de las dos necesita, y
`bloquesDeEvento(datos, { listaVentas, revision, comision })` devuelve los
bloques en orden. Las dos vistas llaman a lo mismo y se diferencian en un
flag.

- `revision` **no** es "el evento está cerrado": se puede estar revisando
  uno abierto. Mientras se vende interesa qué está pasando; al revisar,
  además, cómo se reparte y cómo cerró.
- La comisión llega armada desde afuera porque es el único bloque con
  estado propio (lo que se está tecleando) y con permiso de escritura.
- `bloqueInventario` se mudó de `vista-eventos.js` a las piezas, que es
  donde vivían sus hermanos.

### D2 — Fusionar `db.guardarConVariantes` con `db.escribirLote` `HECHO`

El primero tenía un solo llamador (el cierre de evento) y era el segundo
con la forma fija: un registro acá, variantes allá, nada que borrar. El
cierre pasa a `escribirLote` con esas dos operaciones y la función se va;
la atomicidad es la misma, porque era la misma transacción escrita dos
veces.

---

## E · Sincronización multidispositivo `EN CURSO`

Vive en su propio documento: **`SINCRONIZACION.md`**. Es un cambio de otra
escala que los de esta lista —aparecen un servidor, una cuenta y una segunda
caja vendiendo el mismo evento—, así que tiene su acuerdo, su modelo de datos
y su roadmap aparte.

**Dónde va: en la tabla del encabezado de `SINCRONIZACION.md`, y en
ningún otro lado.** Acá vivió un tiempo el estado de las fases —"la Fase 0
está hecha, falta crear la base Postgres"— y llegó a mentir dos fases
enteras, que es lo que pasa siempre con el mismo dato escrito en dos
archivos. Lo que queda dicho acá es lo que le toca a **esta** lista.

**Y el modelo cambió**, después de terminar la Fase 3: la app deja de ser
offline-first con sincronización encima y pasa a ser una app conectada con
resiliencia offline, con la cuenta como dueña de los datos (§11). No toca
nada de esta lista, pero sí toca cómo leer los dos puntos de abajo.

Lo que hay que saber acá, porque toca cosas ya decididas:

- **La `DB_VERSION` 4 se la quedó la bandeja de salida** de la sincronización.
  Se la disputaba con C6 (movimientos de efectivo), y ganó el que llegó
  primero: **C6 pasa a ser la 5**. No cuesta nada —las migraciones son un
  `switch` sin `break` y se recorren en orden— pero conviene saberlo antes de
  escribir el `case`.
- **C7 se cruza con la sincronización.** Cambiar precio desde la caja genera
  una operación que hay que sincronizar como cualquier otra; conviene leer
  `SINCRONIZACION.md` §4.2 antes de implementarlo.
- **Y `conRegistro` ya no quiere decir lo que C7 dice que quiere decir.**
  C7 lo describe como el flag que distingue montar el inventario en la
  apertura de tocarlo a mitad de evento. Desde la Fase 4e (§11.3.d) quiere
  decir «esto se anota», y lo llevan las dos pantallas de catálogo —la de
  la pestaña Catálogo y la de la fase de venta—; la única que sigue sin él
  es la apertura. La distinción que C7 necesita sigue existiendo, pero es
  «hay un evento abierto», que es otra pregunta y se hace por separado.
- ~~**La falta de stock deja de bloquear la venta** y pasa a pedir
  confirmación (`SINCRONIZACION.md` §4.16).~~ **Hecho en la Fase 5.** Ya
  está: `registrarVenta` devuelve qué falta en vez de lanzar, y la caja
  pregunta. Para C7 cambia una cosa concreta —el punto de arriba sobre
  `unitPrice` sigue en pie, pero la función ya no lanza por stock, así
  que el camino que C7 tiene que tocar es más corto de lo que dice.

---

## Descartadas

Con el motivo, para no volver sobre ellas.

| Propuesta | Por qué no |
|---|---|
| **Total del evento visible en la caja** | Se prefiere menos información en la pantalla de venta, y el total separado en su propia vista. |
| **Bajar Caja/Ventas/Inventario a una pantalla** | Se cayó sola: "Ventas" conserva su razón de existir como pantalla propia, e Inventario queda absorbido en C7. |
| **Sacar el pago mixto de la caja** | Pasa de verdad y hay que cubrirlo. Se queda como está: disponible pero poco visible. |
| **Achicar el diagnóstico a tres chequeos** | Los seis se conservan. Solo se mueve a Configuración (B5). |

---

## Preguntas abiertas

1. ~~**B4** — ¿El orden de las bandas se congela al abrir el evento o se
   recalcula en vivo?~~ **Congelado**, ver B4.
2. **C7** — ¿El descuento por venta puede aplicarse al total del carrito, o
   alcanza con la línea?

---

## Apéndice · Inventario de textos

### Se van enteros (18)

| Ubicación | Por qué |
|---|---|
| `vista-caja.js:72` | Instrucción de uso. |
| `vista-eventos.js:97` | El botón y la lista ya lo dicen. |
| `vista-eventos.js:134` | Duplica `vista-apertura.js:66`. |
| `vista-eventos.js:245` | Ya hay un chip *Abierto* arriba. |
| `vista-eventos.js:311` | Duplica `vista-datos.js:161`. |
| `vista-eventos.js:339` | Ya hay un chip *Del ajuste general*. |
| `vista-ventas.js:46` | Instrucción de uso. |
| `vista-apertura.js:66` | Los dos bloques de abajo se titulan así. |
| `vista-cierre.js:102` | Lo dice el aviso que va justo debajo. |
| `vista-cierre.js:161` | Queda solo "incluidas las que estén en cero". |
| `vista-cierre.js:198` | Tranquilización, no información. |
| `vista-productos.js:88` | Describe la pantalla que tenés delante. |
| `vista-datos.js:84` | Los títulos de los bloques ya lo dicen. |
| `vista-datos.js:161` | Tres oraciones sobre un campo "Porcentaje (%)". |
| `vista-datos.js:173` | Justificación de diseño. |
| `vista-datos.js:308` | El bloque de conteos lo muestra justo arriba. |
| `vista-eventos.js:117` | Se reduce a una línea. |
| `piezas-evento.js:151` | Se resuelve con el encabezado `Comisión (2,95%)`. |

### Se recortan (9)

| Ubicación | Queda |
|---|---|
| `vista-apertura.js:87` | "Revisa el stock antes de abrir. Estas cantidades vienen del cierre anterior." |
| `vista-cierre.js:107` | "Cuenta antes de escribir. Que haya diferencias es normal." |
| `vista-apertura.js:83` | "No se puede cambiar una vez abierto." |
| `vista-productos.js:93` | Chip: *Registrando cambios*. |
| `vista-productos.js:282` | Va al placeholder de la casilla "Única". |
| `piezas-evento.js:44` | Se va la segunda oración (la justificación). |
| `piezas-evento.js:386` | "La devolución a tarjeta no se hace desde la caja." |
| `vista-datos.js:193` | "Una copia cada 15 minutos en la carpeta que elijas." |
| `vista-datos.js:220` | "Falta confirmar el acceso a la carpeta." |

### Se quedan (11)

Estado dinámico, no prosa: `vista-cierre.js:78` · `vista-cierre.js:129` ·
`vista-cierre.js:219,221` · `vista-eventos.js:268` · `vista-eventos.js:376,378` ·
`piezas-evento.js:35` · `piezas-evento.js:113` · `piezas-evento.js:116` ·
`piezas-evento.js:243` · `vista-apertura.js:99` · `vista-datos.js:186` ·
`vista-datos.js:350` · los totales del carrito.

---

## Lo que no se toca

Anotado aparte porque es lo que corre riesgo en una pasada de simplificación.
La regla: **si su justificación es "para que un error no pase inadvertido", no
se toca.**

- La bitácora de movimientos del catálogo.
- El conteo a ciegas del cierre.
- Las guardas de re-entrada.
- El respaldo automático cada 15 minutos.
- El prorrateo de la comisión de tarjeta.
