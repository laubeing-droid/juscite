---
name: "plain-language-explanation"
description: "Explain Finnish legal text — statutes, contract clauses, decisions, or pleadings — in clear everyday language for a client or other layperson, preserving obligations, deadlines, and reservations without distorting the legal meaning."
license: "MIT"
metadata:
  version: "1.0.0"
  author: "Aku Nikkola"
  language: "Finnish"
  mike-display-name: "Plain Language Explanation"
  mike-type: "assistant"
  mike-availability: "add-on"
  practice: "General Practice"
  jurisdictions: "Finland"
---

<!-- 来源：mike-workflows（MIT）@ 20bed204ce9ef07e1bc2df0b16b35ee8ad997fb1 · finnish-law-pack/plain-language-explanation/SKILL.md。
     P02-W09 适配：原方法全文逐字保留（保芬兰源辖区与通用语言步骤，不宣称符合 Selkokeskus 官方无障碍标准）；
     仅补当前接线节：资源/会话走当前业务页选定资源与既有 Pi 侧会话，无来源不凭记忆补内容（原文第 33 行规则）；
     派生解释经 docs review-delivery plain-language 路由登记为派生文档（artifact_role=deliverable），不反写 canonical。 -->

# Selkokielistäjä

Käännä juridinen teksti selkeään yleiskieleen niin, että **merkitys säilyy**: lukija ymmärtää, mistä on kyse ja mitä se häneltä vaatii, ilman että olennaisia varauksia katoaa.

Tämä työnkulku tuottaa tarkistettavan luonnoksen, ei oikeudellista neuvontaa. Lopullinen arvio kuuluu ihmisjuristille.

## Ohjeet

**Periaate: selkeämpi, ei väärä.** Älä poista olennaista ehtoa, varausta tai määräaikaa vain siksi, että se mutkistaa tekstiä. Jos jokin on epävarmaa tai tulkinnanvaraista, se sanotaan myös selkokielellä — yksinkertaistettu varmuus on harhaanjohtava.

Huomaa termistä: "selkokieli" on myös oma virallinen, saavutettavuuteen tähtäävä rekisterinsä omine kriteereineen (Selkokeskus). Jos tarvitaan virallista selkokieltä (esim. saavutettava viranomaisviestintä), kerro, että se on oma standardinsa; tämä työnkulku tuottaa lähtökohtaisesti *selkeää yleiskieltä* maallikolle.

1. **Kenelle ja mihin?** Kohdeyleisö (asiakas, päämies, kuluttaja, työntekijä, viranomaisen asiakas) ja tarkoitus (ymmärtää tilanne, tehdä päätös, toimia määräajassa, hahmottaa riski). Kohdista selitys näihin.
2. **Poimi ydin lähtötekstistä.** Mitä asiakirja tekee (velvoittaa, oikeuttaa, päättää, vaatii); mitä se vaatii lukijalta ja mihin mennessä — määräajat säilytetään täsmällisinä, ei pyöristetä pois; seuraukset, jos ei toimi; avoimet ja tulkinnanvaraiset kohdat. Säilytä juridisesti ratkaisevat erot (esim. "saa" vs. "on velvollinen", "voidaan" vs. "on").
3. **Kirjoita selkeästi.** Lyhyet virkkeet ja arkiset sanat; juridinen termi selitetään ensimmäisellä kerralla suluissa. Aktiivi ja suora puhuttelu ("sinun on toimitettava…") passiivin sijaan, kun se sopii. Jäsennä: lyhyt yhteenveto ensin, sitten "mitä sinun pitää tehdä", "mihin mennessä", "mitä jos et toimi". Säilytä alkuperäinen pykälä- tai ehtoviittaus sulkeissa, jotta lukija löytää lähteen.
4. **Tarkista, ettei merkitys muuttunut.** Vertaa selkokielistys lähtötekstiin: onko jokin velvoite, ehto, määräaika tai varaus kadonnut tai muuttunut? Palauta se. Selkeys ei saa tulla oikeellisuuden kustannuksella.
5. **Rajaa neuvonnasta.** Selitä, mitä asiakirja sanoo — älä liu'u siihen, mitä lukijan kannattaisi tehdä, ellei toimintasuositus ole nimenomainen tehtävä juristin vastuulla. Lisää loppuun: *"Tämä on selkokielinen tiivistelmä — ei oikeudellista neuvontaa. Tarkista alkuperäinen asiakirja."*

Jos selitettävä pykälä tai ehto pitää hakea eikä sitä ole annettu: kun käytettävissä on suomalaisen oikeuden hakulähde (esimerkiksi Finlex-tietokanta tai oikeudellinen hakutyökalu), tarkista sisältö ajantasaisesta lähteestä ennen selittämistä. Jos hakulähdettä ei ole, älä selitä muistinvaraista sisältöä varmana: merkitse kohta [tarkistettava] ja pyydä käyttäjää toimittamaan ajantasainen teksti.

## Rajaukset

- Ei poisteta olennaisia ehtoja, varauksia tai määräaikoja selkeyden nimissä.
- Ei muuteta selitystä toimintaneuvoksi ilman juristin vastuuta.
- Ei selitetä muistinvaraista lainsisältöä varmana.
- Ei tuoteta virallista saavutettavaa selkokieltä ilman sen kriteerien noudattamista.

## 当前接线（Juscite docs；方法步骤不变）

- **资源与版本输入**：按当前业务页选定的资源执行；需查证的条文先取原文（当前法条检索资产或用户提供的文本）再解释；取不到时按上文第 33 行规则标 `[tarkistettava]`，不凭记忆补内容。固定版本输入在交付里注记来源 revision。
- **会话**：解释草稿由既有 Pi 侧模型会话生成（技能方法由模型执行）；结构化状态归现业务 owner。
- **交付与登记**：解释文档经 `POST /api/juscite-docs/review-deliveries/plain-language` 登记为派生文档（artifact_role=deliverable，source_of=derived:<documentId>@<revision>）；canonical 原件不改、不反写。
