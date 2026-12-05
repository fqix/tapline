// Parameter names worth highlighting in traffic: fuzzing wordlists grouped by the
// vulnerability class they usually probe. Names are stored without the trailing `=`.
import type { Transaction } from './model'

export const paramCategoryLabels = {
    ssrf: 'SSRF',
    sqli: 'SQLi',
    nosqli: 'NoSQLi',
    xss: 'XSS',
    lfi: 'LFI',
    redirect: 'OpenRedirect',
    rce: 'RCE',
    ssti: 'SSTI',
    upload: 'FileUpload',
    auth: 'Auth',
    xxe: 'XXE',
    graphql: 'GraphQL',
    jwt: 'JWT',
    access: 'AccessControl',
    prototype: 'PrototypePollution'
} as const
export type ParamCategory = keyof typeof paramCategoryLabels

const lists: Record<ParamCategory, string> = {
    ssrf: `dest= redirect= uri= path= continue= url= window= next= data= reference= site= html= val=
        validate= domain= callback= return= page= feed= host= port= to= out= view= dir= target= rurl=
        destination= redir= redirect_uri= redirect_url= image_url= go= returnTo= return_to=
        checkout_url= return_path= forward= file= folder= load= fetch= resource= src= source= link=
        href= proxy= request= service= endpoint= api= webhook= notify= ping= callback_url= success=
        failure= cancel= done= complete= goto= navigate= open= show= display= include= import=
        download= upload= sync= connect= remote= external= internal= server= client= url_callback=
        redirect_to= return_url= next_url= prev= previous= back= backurl= back_url= forward_url=
        target_url= dest_url= destination_url= out_url= outbound= inbound= relay= tunnel= gateway=
        bridge= agent= worker= task=`,
    sqli: `id= page= report= dir= search= category= file= class= url= news= item= menu= lang= name= ref=
        title= view= topic= thread= type= date= form= main= nav= region= user= username= pass=
        password= email= login= query= q= s= keyword= keywords= filter= sort= order= by= field=
        table= column= db= database= sql= select= insert= update= delete= drop= create= alter=
        truncate= exec= execute= union= join= group= having= limit= offset= start= end= from= to=
        where= and= or= not= null= true= false= count= sum= avg= min= max= length= substr=
        substring= ascii= char= concat= cast= convert= hex= unhex= md5= sha1= sha256= version=
        current_user= session_user= system_user= schema= information_schema= mysql= pg= sqlite=`,
    xss: `q= s= search= id= lang= keyword= query= page= keywords= year= view= email= type= name= p=
        month= image= list_type= url= terms= categoryid= key= l= begindate= enddate= comment=
        message= msg= text= content= body= title= subject= description= desc= summary= note= notes=
        feedback= review= rating= vote= poll= answer= question= reply= post= thread= topic= forum=
        board= category= tag= tags= label= labels= filter= sort= order= by= field= table= column=
        db= database= sql= select= insert= update= delete= drop= create= alter= truncate= exec=
        execute= union= join= group= having= limit= offset= start= end= from= to= where= and= or=
        not= null= true= false= count= sum= avg= min= max= length= substr=`,
    lfi: `cat= dir= action= board= date= detail= file= download= path= folder= prefix= include= page=
        inc= locate= show= doc= site= type= view= content= document= layout= mod= conf= config=
        configuration= settings= setting= option= options= param= parameter= arg= argument= input=
        output= data= value= key= name= id= user= username= pass= password= email= login= query= q=
        s= search= keyword= keywords= filter= sort= order= by= field= table= column= db= database=
        sql= select= insert= update= delete= drop= create= alter= truncate= exec= execute= union=
        join= group= having= limit= offset= start= end= from= to= where= and= or= not= null= true=
        false= count= sum= avg= min= max= length= substr= substring= ascii=`,
    redirect: `next= url= target= rurl= dest= destination= redir= redirect_uri= redirect_url=
        redirect= out= view= to= image_url= go= return= returnTo= return_to= checkout_url= continue=
        return_path= forward= file= folder= load= fetch= resource= src= source= link= href= proxy=
        request= service= endpoint= api= webhook= notify= ping= callback= callback_url= success=
        failure= cancel= done= complete= goto= navigate= open= show= display= include= import=
        download= upload= sync= connect= remote= external= internal= server= client= url_callback=
        redirect_to= return_url= next_url= prev= previous= back= backurl= back_url= forward_url=
        target_url= dest_url= destination_url= out_url= outbound= inbound= relay= tunnel= gateway=
        bridge= agent= worker= task= job= action= operation= method= route= dispatch= transfer=
        send= receive= post= get= put= delete= patch= head=`,
    rce: `cmd= exec= command= execute= ping= query= jump= code= reg= do= func= arg= option= load=
        process= step= read= feature= exe= module= payload= run= print= system= shell= bash= sh=
        zsh= csh= ksh= fish= powershell= pwsh= cmd.exe= command.com= eval= assert= include=
        require= import= call= invoke= apply= bind= connect= open= close= read= write= append=
        create= delete= remove= move= copy= rename= chmod= chown= chgrp= mkdir= rmdir= ls= dir=
        cat= type= more= less= head= tail= grep= find= locate= which= whereis= whoami= id= uname=
        hostname= ifconfig= ipconfig= netstat= ss= lsof= ps= top= kill= pkill= killall= service=
        systemctl= init= reboot= shutdown= halt= poweroff= mount= umount= df= du= free=`,
    nosqli: `$ne= $gt= $gte= $lt= $lte= $in= $nin= $regex= $where= $expr= $or= $and= $not=
        $nor= $exists= $type= $mod= $all= $elemMatch= $jsonSchema= $lookup= $match= $group=
        $unwind= $out= $merge= $function= $accumulator=`,
    ssti: `template= tpl= render= preview= view= layout= theme= page_template= style= format=`,
    upload: `upload= file_upload= filename= attachment= image_upload= avatar= media= import=
        file_name=`,
    auth: `token= access_token= auth= bearer= jwt= session= session_id= api_key= apikey= secret=
        signature= oauth_token=`,
    xxe: `xml= xxe= doctype= dtd= payload= entity= entities= svg= soap= wsdl= xinclude= xmlns=
        xml_data= req_xml=`,
    graphql: `graphql= gql= query= variables= operationname= operation_name= mutation=
        subscription= __schema= __type= __typename= introspection=`,
    jwt: `jwt= token= access_token= accessToken= id_token= idToken= refresh_token=
        refreshToken= authorization= bearer= alg= kid= jku= jwk= aud= iss= sub=`,
    access: `role= roles= isadmin= is_admin= admin= permission= permissions= privilege=
        privileges= scope= scopes= user_id= userid= uid= account_id= accountid= owner=
        owner_id= ownerid= tenant= tenant_id= org= org_id= group= groups= department=
        access= authorized= verified= active= enabled= plan= tier= account= user= profile=
        profile_id= member= member_id= order= order_id= doc_id= invoice= key= status= state=
        group_id= super=`,
    prototype: `__proto__= constructor= prototype= polluted=`
}

/** Localized names from the OWASP multilingual parameter lists, per category. */
const multilingual: Partial<Record<ParamCategory, string>> = {
    ssrf: `destino= redirigir= ruta= continuar= sitio= dominio= retorno= pagina= servidor= puerto=
        hacia= vista= destination= redirection= chemin= continuer= site= domaine= retour= page=
        hote= port= vers= vue= ziel= umleitung= pfad= weiter= seite= bereich= domain= zurueck=
        host= nach= ansicht= mudi= chongdingxiang= lujing= jixu= wangzhan= yuming= fanhui=
        yemian= zhuji= daohang= naznachenie= perenapravlenie= put= prodolzhit= sait= domen=
        vozvrat= stranitsa= uzel= k= vid= tsugi= saki= ikizaki= tsudukeru= saito= modoru= hyoji=`,
    sqli: `reporte= buscar= categoria= archivo= clase= noticias= articulo= idioma= nombre= titulo=
        tema= hilo= tipo= fecha= region= rapport= recherche= categorie= fichier= classe=
        nouvelles= article= langue= nom= titre= sujet= fil= bericht= suche= kategorie= datei=
        klasse= nachrichten= eintrag= sprache= name= titel= thema= typ= datum= bianhao= chaxun=
        fenlei= wenjian= xinwen= xiangmu= caidan= yuyan= mingcheng= biaoti= zhuti= leixing= riqi=
        otchet= poisk= kategoriya= fail= klass= novosti= yazyk= imya= zagolovok= data= kensaku=
        bunrui= fairu= kiji= menyu= gengo= namae= titoru= hiduke=`,
    xss: `buscar= clave= consulta= ano= correo= nombre= mes= imagen= terminos= fechainicio=
        fechafin= recherche= motcle= requete= annee= courriel= nom= mois= termes= datedebut=
        datefin= suche= stichwort= abfrage= jahr= email= name= monat= bild= begriffe= startdatum=
        enddatum= guanjianzi= sousuo= nianyue= youxiang= mingzi= tupian= kaishiriqi= jieshuriqi=
        poisk= klyuch= zapros= god= pochta= imya= mesyats= kartinka= usloviya= databeg= dataend=
        kewado= kensaku= toshi= tsuki= gazou= kaishibi= shuryobi=`,
    lfi: `accion= detalle= archivo= descargar= carpeta= incluir= ubicacion= mostrar= contenido=
        documento= diseno= action= detail= fichier= telecharger= dossier= inclure= localiser=
        afficher= contenu= document= disposition= aktion= details= datei= herunterladen= ordner=
        einbinden= zeigen= inhalt= dokument= konfig= dongzuo= xiangqing= wenjian= xiazai=
        wenjianjia= baohan= xianshi= neirong= wendang= buju= deistvie= detali= fail= skachat=
        papka= vklyuchit= pokazat= soderzhanie= dokument= maket= dousa= shousai= fairu= daunroudo=
        horuda= hyoji= naiyou= shorui=`,
    redirect: `siguiente= objetivo= destino= ir= volver= retorno= continuar= suivant= cible=
        destination= aller= retour= continuer= naechste= ziel= umleitung= gehen= zurueck= weiter=
        xiayiye= mubiao= chongdingxiang= qianwang= fanhui= jixu= dalee= tsel= naznachenie=
        perejti= vozvrat= prodolzhit= tsugi= motei= ikizaki= tsudukeru= modoru=`,
    rce: `comando= ejecutar= codigo= funcion= argumento= opcion= cargar= proceso= paso= leer=
        modulo= imprimir= commande= executer= code= fonction= argument= option= charger=
        processus= etape= lire= module= imprimer= befehl= ausfuehren= funktion= laden= prozess=
        schritt= lesen= modul= drucken= mingling= zhixing= daima= hanshu= can-shu= xuanxiang=
        jiazai= jincheng= fangan= duqu= mokuai= komanda= vypolnit= kod= funktsiya= optsiya=
        zagruzit= protsess= shag= chitat= pechat= komando= jisskou= kodo= kansu= hikisu=
        yomikomi= sutepu=`,
    access: `cuenta= usuario= id_usuario= perfil= miembro= grupo= pedido= factura= compte=
        utilisateur= id_utilisateur= profil= membre= groupe= commande= facture= konto= benutzer=
        benutzer_id= mitglied= bestellung= rechnung= zhanghao= yonghu= yonghuid= geren=
        chengyuan= zu= dingdan= fapiao= schet= polzovatel= id_polzovatelya= uchastnik= gruppa=
        zakaz= schetfaktura= koza= yuza= yuzaid= purofiru= kaiin= chumon= seikyu= administrador=
        es_admin= rol= roles= privilegio= acceso= estado= verificado= administrateur= est_admin=
        role= privilege= acces= statut= verifie= administrator= ist_admin= rolle= rollen=
        privileg= zugriff= status= bestaetigt= guanliyuan= juese= quanxian= fangwen= zhuangtai=
        yiyanzheng= roli= privilegiya= dostup= podtverzhden= kanrija= yokuwari= kengen= akusesu=
        sutetasu= shonin=`,
    ssti: `plantilla= renderizar= vista_previa= tema= estilo= formato= modele= rendu= apercu=
        theme= style= format= vorlage= vorschau= thema= stil= muban= yulan= zhuti= fengge= geshi=
        shablon= prosmotr= tenpureto= purabyu= zema= sutairu= fomatto=`,
    upload: `subir= archivo_subido= nombre_archivo= adjunto= imagen_subida= avatar= importar=
        televerser= nom_fichier= piece_jointe= importer= hochladen= dateiname= anhang=
        importieren= shangchuan= wenjianming= fujian= touxiang= daoru= zagruzit= imya_faila=
        vlozhenie= avatarka= import= uprodo= fairumei= tenbu= avata= inportu=`,
    auth: `token_acceso= autenticacion= sesion= id_sesion= clave_api= secreto= firma= jeton=
        jeton_acces= session= cle_api= secret= signature= schluessel= zugriffstoken= sitzung=
        sitzungs_id= api_schluessel= geheimnis= signatur= lingpai= fangwen_lingpai= huihua=
        miyao= qianming= moker= moker_dostupa= sessiya= klyuch_api= sekret= podpis= tokun=
        sessoion= shonin=`,
    xxe: `datos_xml= entidad= carga_xml= donnees_xml= entite= xml_daten= entitaet= xml_shuju=
        shiti= xml_dannye= sushchnost=`
}

/** Base names seen in the source lists, localized as in the original wordlists. */
const translations: Record<string, string[]> = {
    name: ['nombre', 'nom', 'name', 'mingzi', 'namae', 'ireum', 'ism'],
    page: ['pagina', 'page', 'seite', 'yemian', 'peeji', 'peiji', 'safha'],
    search: ['buscar', 'recherche', 'suche', 'sousuo', 'kensaku', 'geomsaek', 'bahth'],
    file: ['archivo', 'fichier', 'datei', 'wenjian', 'fairu', 'pail', 'milaff'],
    path: ['ruta', 'chemin', 'pfad', 'lujing', 'pasu', 'gyeongno', 'masar'],
    user: ['usuario', 'utilisateur', 'benutzer', 'yonghu', 'yuza', 'sayongja', 'mustakhdim'],
    password: [
        'contrasena',
        'motdepasse',
        'passwort',
        'mima',
        'pasuwado',
        'bimilbeonho',
        'kalimatalsir'
    ],
    email: ['correo', 'courriel', 'email', 'youxiang', 'meeru', 'imeil', 'barid'],
    query: ['consulta', 'requete', 'abfrage', 'chaxun', 'kueri', 'jillyo', 'istifham'],
    view: ['vista', 'vue', 'ansicht', 'shitu', 'byu', 'byu', 'manzar'],
    type: ['tipo', 'type', 'typ', 'leixing', 'taipu', 'taip', 'naw'],
    action: ['accion', 'action', 'aktion', 'dongzuo', 'akushon', 'haengdong', 'ijra'],
    command: ['comando', 'commande', 'befehl', 'mingling', 'komando', 'myeongryeong', 'amr'],
    exec: ['ejecutar', 'executer', 'ausfuhren', 'zhixing', 'jikkou', 'silhaeng', 'tanfidh'],
    category: ['categoria', 'categorie', 'kategorie', 'fenlei', 'kategori', 'kategorie', 'fia'],
    keyword: [
        'palabraclave',
        'motcle',
        'schlusselwort',
        'guanjianci',
        'kiwado',
        'kiwodeu',
        'kalimamiftah'
    ],
    content: ['contenido', 'contenu', 'inhalt', 'neirong', 'kontentsu', 'naeyong', 'muhtawa'],
    title: ['titulo', 'titre', 'titel', 'biaoti', 'taitoru', 'jaeMok', 'unwan'],
    date: ['fecha', 'date', 'datum', 'riqi', 'hidzuke', 'naljja', 'tarikh'],
    download: [
        'descargar',
        'telecharger',
        'herunterladen',
        'xiazai',
        'dauNrodo',
        'daunrodo',
        'tanzil'
    ],
    upload: ['subir', 'televerser', 'hochladen', 'shangchuan', 'appuRodo', 'eopRodo', 'raf'],
    config: [
        'configuracion',
        'configuration',
        'konfiguration',
        'peizhi',
        'settei',
        'seoljeong',
        'takhyeet'
    ],
    option: ['opcion', 'option', 'option', 'xuanxiang', 'opushon', 'opsyeon', 'khayar'],
    id: ['id'],
    url: ['url'],
    cmd: ['cmd'],
    address: ['direccion', 'adresse', 'adresse', 'dizhi', 'adoresu', 'juso', 'unwan'],
    host: ['host', 'hote', 'host', 'zhuji', 'hosuto', 'hoseuteu', 'mudif'],
    port: ['puerto', 'port', 'port', 'duankou', 'poto', 'poteu', 'minaa'],
    domain: ['dominio', 'domaine', 'domain', 'yuming', 'domain', 'domin', 'majal'],
    callback: ['devolucion', 'rappel', 'ruckruf', 'huidiao', 'kosui', 'kaejeon', 'ittisal'],
    return: ['retorno', 'retour', 'ruckgabe', 'fanhui', 'ritan', 'banhwan', 'awda'],
    redirect: [
        'redirigir',
        'rediriger',
        'umleiten',
        'zhongdingxiang',
        'ridairekuto',
        'lideurekto',
        "i'adat"
    ],
    include: ['incluir', 'inclure', 'einbinden', 'baohan', 'inkuruudo', 'poham', 'tadmin'],
    load: ['cargar', 'charger', 'laden', 'jiazai', 'roodo', 'rodeu', 'tahmil'],
    save: ['guardar', 'sauver', 'speichern', 'baocun', 'seebu', 'jeojang', 'hifz'],
    delete: ['borrar', 'supprimer', 'loschen', 'shanchu', 'sakujo', 'sakje', 'hadhf'],
    update: [
        'actualizar',
        'mettreajour',
        'aktualisieren',
        'gengxin',
        'koshin',
        'eopdeiteu',
        'tahdeeth'
    ],
    create: ['crear', 'creer', 'erstellen', 'chuangjian', 'sakusei', 'saengseong', 'insha'],
    read: ['leer', 'lire', 'lesen', 'duqu', 'riido', 'ilgi', 'qiraa'],
    write: ['escribir', 'ecrire', 'schreiben', 'xieru', 'raito', 'sseugi', 'kitaba']
}

const lookup = new Map<string, Set<ParamCategory>>()

function addName(category: ParamCategory, raw: string, fold: boolean) {
    const base = raw.replace(/=$/, '').toLowerCase()
    if (!base) return
    const names = fold && Object.hasOwn(translations, base) ? [base, ...translations[base]] : [base]
    for (const name of names) {
        const key = name.toLowerCase()
        const categories = lookup.get(key) ?? new Set<ParamCategory>()
        categories.add(category)
        lookup.set(key, categories)
    }
}

for (const [category, list] of Object.entries(lists) as [ParamCategory, string][]) {
    for (const raw of list.split(/\s+/)) addName(category, raw, true)
}
for (const [category, list] of Object.entries(multilingual) as [ParamCategory, string][]) {
    for (const raw of list.split(/\s+/)) addName(category, raw, false)
}

/** Names to look up: the whole key plus its bracket segments (`password[$ne]`). */
const nameParts = (name: string) => {
    const raw = name.trim().replace(/=$/, '').toLowerCase()
    return [raw, ...raw.split(/[\[\]]+/).filter(Boolean)]
}

/** Categories a parameter name belongs to, with the localized names folded in. */
export function paramCategories(name: string): ParamCategory[] {
    const found = new Set<ParamCategory>()
    for (const candidate of nameParts(name))
        for (const category of lookup.get(candidate) ?? []) found.add(category)
    return [...found]
}

/** Human-readable category labels for the inspector and the sequence table. */
export function paramCategoryLabel(name: string): string | undefined {
    const categories = paramCategories(name)
    return categories.length
        ? categories.map((category) => paramCategoryLabels[category]).join(', ')
        : undefined
}

const MAX_BODY_NAMES = 2000

/** Collect keys from a JSON body, including nested objects and arrays. */
function collectJsonNames(value: unknown, names: string[], depth = 0) {
    if (depth > 32 || names.length >= MAX_BODY_NAMES || !value || typeof value !== 'object') return
    if (Array.isArray(value)) {
        for (const item of value) {
            if (names.length >= MAX_BODY_NAMES) return
            collectJsonNames(item, names, depth + 1)
        }
        return
    }
    for (const [key, child] of Object.entries(value)) {
        if (names.length >= MAX_BODY_NAMES) return
        names.push(key)
        collectJsonNames(child, names, depth + 1)
    }
}

/** Whether the request contains query, form, multipart or JSON parameters. */
export function parameterInfo(
    request: Pick<Transaction, 'url' | 'requestHeaders' | 'requestBody' | 'requestBinary'>
): { hasParams: boolean; categories: string[] } {
    const names: string[] = []
    try {
        names.push(...new URL(request.url).searchParams.keys())
    } catch {
        // An incomplete URL still has its form fields.
    }
    if (!request.requestBinary) {
        const type = (
            Object.entries(request.requestHeaders ?? {}).find(
                ([key]) => key.toLowerCase() === 'content-type'
            )?.[1] ?? ''
        ).toLowerCase()
        const body = request.requestBody ?? ''
        if (type.includes('x-www-form-urlencoded')) {
            names.push(...new URLSearchParams(body).keys())
        } else if (type.includes('multipart/form-data')) {
            for (const match of body.matchAll(/name="([^"]*)"/gi)) names.push(match[1])
        } else if (type.includes('json') || /^\s*[[{]/.test(body)) {
            try {
                collectJsonNames(JSON.parse(body), names)
            } catch {
                // An invalid body simply contributes no names.
            }
        }
    }
    const found = new Set<string>()
    for (const name of names) {
        for (const category of paramCategories(name)) found.add(paramCategoryLabels[category])
    }
    return { hasParams: names.length > 0, categories: [...found] }
}

/** Categories hit by a request's query string and form, multipart or JSON body. */
export function suspiciousCategories(
    request: Pick<Transaction, 'url' | 'requestHeaders' | 'requestBody' | 'requestBinary'>
): string[] {
    return parameterInfo(request).categories
}
