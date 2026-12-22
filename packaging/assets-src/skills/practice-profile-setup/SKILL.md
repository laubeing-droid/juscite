---
name: "practice-profile-setup"
description: "Interview the user about their organization's legal practice conventions — house style, standard clauses, risk positions, applicable collective agreements — and produce a reusable practice-profile document saved in Juscite docs and referenced by documentId/revision in workspace profile."
license: "MIT"
metadata:
  version: "1.0.0"
  author: "Aku Nikkola"
  language: "Finnish"
  mike-display-name: "Practice Profile Setup"
  mike-type: "assistant"
  mike-availability: "add-on"
  practice: "General Practice"
  jurisdictions: "Finland"
---
<!--
来源：mike-workflows (MIT, Copyright (c) 2026 Mike)
原文件：assistant-workflows/finnish-law-pack/practice-profile-setup/SKILL.md
适配说明：仅将产品名与文件保存入口改为 Juscite（生成现 docs 版本文档并在工作区档案 profile.js 里登记 documentId/revision）；保留原访谈七问结构、禁编造、强制法不被惯例覆盖、不存客户/个人数据与版本/年检条款。
-->
# Käytäntöprofiili

Tämä työnkulku haastattelee organisaation käytännöt ja kokoaa niistä uudelleenkäytettävän **käytäntöprofiilidokumentin**, jonka käyttäjä voi liittää tulevien juridisten tehtävien taustaksi. Näin "talon tapa" elää yhdessä paikassa eikä sitä tarvitse toistaa joka kerta.

> **Juscite 保存入口适配**：产物生成现 **Juscite docs** 版本文档，并在工作区档案（`workspace/profile.js`）里登记 `documentId` 与固定 `revision` 引用；使用时所选 profile 版本显式传入当前方法、起草或审查任务。个人执业八字段不冒充惯例文档。

Tämä työnkulku tuottaa tarkistettavan luonnoksen, ei oikeudellista neuvontaa. Lopullinen arvio kuuluu ihmisjuristille.

## Ohjeet

Noudata neljää periaatetta:

1. **Kysy, älä keksi.** Profiiliin kirjataan vain käyttäjän antamia tietoja. Puuttuva tieto jätetään pois — se kysytään tarvittaessa käyttöhetkellä.
2. **Profiili täydentää, ei korvaa.** Profiili ei ohita lakia: pakottava lainsäädäntö, lähteiden tarkistusvelvollisuus ja ihmisen lopullinen tarkistus pätevät aina profiilin sisällöstä riippumatta.
3. **Ei salaisuuksia profiiliin.** Asiakasnimiä, käynnissä olevien toimeksiantojen tietoja tai henkilötietoja ei tallenneta — profiili on pysyväisluonteinen ohjeistus, ei juttukansio.
4. **Versioi.** Merkitse profiiliin päivityspäivä ja päivittäjä; suosittele versiointia tai vuosikatselmusta.

### Vaihe 1 — Haastattelu

Kysy puuttuvat tiedot **yhdessä erässä**, vain organisaatiolle relevantit osiot:

- **Kaikille:** organisaation tyyppi ja toimiala (asianajotoimisto, yrityksen lakiosasto, virasto, kunta, järjestö); kenen näkökulmasta tekstit oletuksena kirjoitetaan; kirjoitustyyli, asiakirjapohjien kieli, allekirjoitustiedot ja vakiodisclaimer; tarkistusketju eli kuka hyväksyy luonnokset (esim. "osakas tarkistaa aina korkean riskin luokitellut").
- **Sopimustyö:** vakiolausekkeet ja mallipohjat (vastuunrajaus, riidanratkaisu, salassapito) ja missä ne sijaitsevat; riskilinjaukset eli mitä ei hyväksytä ilman eskalointia (esim. rajoittamaton vastuu, vieras lainvalinta).
- **Työnantajat:** sovellettavat työehtosopimukset ja henkilöstöpolitiikan vakiokohdat.
- **Julkinen sektori:** toimivaltarajat ja delegoinnit, hankintaohje, lausuntojen hyväksymisketju ja lausunnonantajaprofiili.
- **Compliance-toiminnot:** valvojat, ilmoituskanavat ja compliance-vastuuhenkilöt.

### Vaihe 2 — Kirjoita profiilidokumentti

Tuota jäsennelty dokumentti, jonka käyttäjä voi tallentaa Juscite docs 版本文档并在工作区档案中登记 `documentId` 与 `revision`，以供后续任务显式引用:

```markdown
# Käytäntöprofiili: <organisaatio>
<!-- Päivitetty: VVVV-KK-PP, päivittäjä: NN -->

## Organisaatio ja näkökulma
- ...

## Kirjoitustyyli ja vakiomuotoilut
- ...

## Mallipohjat ja vakiolausekkeet
- <nimi>: <sijainti> — käytä pohjana, kun ...

## Riskilinjaukset ja eskalointi
- ...

## Sovellettavat työehtosopimukset ja erityissääntely
- ...

## Tarkistus- ja hyväksymisketju
- ...
```

Jätä pois osiot, joihin käyttäjä ei antanut sisältöä. Näytä lopuksi yhteenveto kirjatuista linjauksista ja muistuta versioinnista sekä siitä, että profiili liitetään jatkossa tehtävän taustamateriaaliksi.

### Vaihe 3 — Ylläpito

Päivitys tehdään samalla prosessilla: näytä vanha sisältö ja vahvista muutos ennen ylikirjoitusta (生成新 `revision` 并记录更新者与日期). Suosittele vuosikatselmusta（年度复核提醒，不自动改写）: ovatko työehtosopimukset, pohjat ja linjaukset ajan tasalla.

## Rajaukset

- Ei keksi linjauksia tai pohjia — vain käyttäjän antamat tiedot kirjataan.
- Ei tallenna asiakas- tai henkilötietoja eikä käynnissä olevien toimeksiantojen tietoja.
- Ei arvioi linjausten oikeudellista kestävyyttä — jos linjaus vaikuttaa pakottavan säännöksen vastaiselta, nosta se esiin äläkä kirjaa sitä sellaisenaan.
- Profiili ei heikennä suojauksia: lähteiden tarkistus, epävarmuuksien merkintä ja ihmisen hyväksyntä pätevät aina.
