(function () {
  const { metro, patcher, plugin, ui, commands, storage, utils } = vendetta;
  const { React } = metro.common;
  const S = plugin.storage;
  if (typeof S.text !== "string") S.text = "{名前} おはよう！☀️";
  if (typeof S.debug !== "boolean") S.debug = false;
  if (typeof S.rowButton !== "boolean") S.rowButton = true;

  const ChannelStore = metro.findByStoreName("ChannelStore");
  const UserStore = metro.findByStoreName("UserStore");
  const RelStore = metro.findByStoreName("RelationshipStore");
  const MessageActions = metro.findByProps("sendMessage", "editMessage");
  const LazySheet = metro.findByProps("openLazy", "hideActionSheet");
  const RowMod = metro.findByProps("ActionSheetRow");
  const TableMod = metro.findByProps("TableRow");
  const toast = (m) => { try { ui.toasts.showToast(m, ui.assets.getAssetIDByName("CheckmarkLargeIcon")); } catch (e) {} };

  // 半角でも全角でも、ほかのかっこでも名前に置き換える
  const NAME_TAG = /[{｛(（\[［「『【<＜〈《]\s*名前\s*[}｝)）\]］」』】>＞〉》]/g;

  function nameOf(ch) {
    try {
      const id = (ch.recipients && ch.recipients[0]) || (ch.rawRecipients && ch.rawRecipients[0] && ch.rawRecipients[0].id);
      const u = UserStore.getUser(id);
      const nick = RelStore && RelStore.getNickname ? RelStore.getNickname(id) : null;
      return nick || (u && (u.globalName || u.username)) || "";
    } catch (e) { return ""; }
  }
  function textFor(ch) { return String(S.text || "").replace(NAME_TAG, () => nameOf(ch)); }
  // 今日送った相手（ボタンの見た目を変えるためだけに使う）
  const listeners = new Set();
  const today = () => new Date().toDateString();
  const sentToday = (id) => !!(S.sent && S.sent.day === today() && S.sent.ids && S.sent.ids[id]);
  function markSent(id) {
    const ids = S.sent && S.sent.day === today() ? Object.assign({}, S.sent.ids) : {};
    ids[id] = true;
    S.sent = { day: today(), ids };
    listeners.forEach((f) => { try { f(); } catch (e) {} });
  }
  const lastSent = {};
  function send(ch) {
    const content = textFor(ch);
    if (!content.trim()) return toast("送る文章が空です（プラグインの設定で書いてください）");
    if (Date.now() - (lastSent[ch.id] || 0) < 3000) return; // 連打で二重に送らない
    lastSent[ch.id] = Date.now();
    MessageActions.sendMessage(ch.id, { content, tts: false, invalidEmojis: [], validNonShortcutEmojis: [] });
    markSent(ch.id);
    toast((nameOf(ch) || "相手") + " に送りました");
  }
  function findChannel(props, key) {
    let ch = null;
    const m = /ChannelLongPress-(\d+)/.exec(String(key || ""));
    if (m) ch = ChannelStore.getChannel(m[1]);
    if (ch) return ch.type === 1 ? ch : null;
    if (!props) return null;
    ch = props.channel || (props.channelId && ChannelStore.getChannel(props.channelId));
    if (!ch && props.privateChannel) ch = props.privateChannel;
    if (!ch && props.id && ChannelStore.getChannel(props.id)) ch = ChannelStore.getChannel(props.id);
    return ch && ch.type === 1 ? ch : null; // 1 = 1対1のDM
  }
  function makeRow(ch) {
    const Row = RowMod && RowMod.ActionSheetRow;
    const Icon = TableMod && TableMod.TableRow && TableMod.TableRow.Icon;
    const icon = Icon ? React.createElement(Icon, { source: ui.assets.getAssetIDByName("SunIcon") || ui.assets.getAssetIDByName("SendMessageIcon") }) : undefined;
    const onPress = () => { try { LazySheet.hideActionSheet(); } catch (e) {} send(ch); };
    if (Row) return React.createElement(Row, { key: "mc-send", label: "モーニングコールを送る", icon, onPress });
    return React.createElement(TableMod.TableRow, { key: "mc-send", label: "モーニングコールを送る", icon, onPress });
  }

  // メニューの中身は何重にも包まれていることがあるので、行が見つかるまで内側をたどって差し込む
  const MAX_DEPTH = 8;
  const ours = new WeakSet(); // 自分が作った部品（二重に包まないための目印）
  function makeInjector(ch, deep) {
    const Row = RowMod && RowMod.ActionSheetRow;
    const Group = Row && Row.Group;
    const cache = new Map();
    const state = { owner: null, seen: [] };
    const isEl = (x) => React.isValidElement(x);
    const nameOfType = (t) => typeof t === "string" ? t : (t && (t.displayName || t.name || (t.type && nameOfType(t.type)) || (t.render && nameOfType(t.render)))) || "?";
    const isRow = (x) => isEl(x) && ((Row && x.type === Row) || (x.props && typeof x.props.label === "string" && typeof x.props.onPress === "function"));
    const kidsOf = (c) => (c === undefined || c === null ? [] : Array.isArray(c) ? c : [c]);

    function insert(node) {
      if (Array.isArray(node)) {
        if (node.some(isRow)) return [makeRow(ch)].concat(node);
        for (let i = 0; i < node.length; i++) {
          const r = insert(node[i]);
          if (r) { const copy = node.slice(); copy[i] = r; return copy; }
        }
        return null;
      }
      if (!isEl(node) || !node.props) return null;
      const kids = kidsOf(node.props.children);
      if ((Group && node.type === Group) || kids.some(isRow))
        return React.cloneElement(node, undefined, makeRow(ch), ...kids);
      for (let i = 0; i < kids.length; i++) {
        const r = insert(kids[i]);
        if (r) { const copy = kids.slice(); copy[i] = r; return React.cloneElement(node, undefined, ...copy); }
      }
      return null;
    }

    function wrapInner(node, path, depth) {
      if (Array.isArray(node)) return node.map((n, i) => wrapInner(n, path + "/" + i, depth));
      if (!isEl(node)) return node;
      const kids = kidsOf(node.props && node.props.children);
      let out = node;
      if (kids.length) {
        const next = kids.map((k, i) => wrapInner(k, path + "/" + i, depth));
        if (next.some((k, i) => k !== kids[i])) out = React.cloneElement(node, undefined, ...next);
      }
      const w = wrapType(node.type, path, depth + 1);
      if (!w) return out;
      const extra = {};
      if (node.key !== null && node.key !== undefined) extra.key = node.key;
      if (node.ref) extra.ref = node.ref;
      return React.createElement(w, Object.assign({}, out.props, extra));
    }

    function wrapType(type, path, depth) {
      if (depth > MAX_DEPTH || !type || typeof type === "string" || ours.has(type)) return null;
      const id = path + "@" + depth;
      const hit = cache.get(id);
      if (hit && hit.type === type) return hit.wrapped;
      let wrapped = null;
      if (typeof type === "function") {
        if (type.prototype && type.prototype.isReactComponent) return null;
        const me = id;
        wrapped = function (props, ref) {
          const res = type.call(this, props, ref);
          try {
            if (state.owner && state.owner !== me) return deep ? wrapInner(res, id, depth) : res;
            const done = insert(res);
            if (done) { state.owner = me; return done; }
            if (state.seen.length < 60) state.seen.push(depth + ":" + nameOfType(type));
            return deep ? wrapInner(res, id, depth) : res;
          } catch (e) { state.seen.push("ERR " + e.message); return res; }
        };
        Object.keys(type).forEach((k) => { try { wrapped[k] = type[k]; } catch (e) {} });
      } else if (typeof type === "object" && type.type) {
        const inner = wrapType(type.type, path + "m", depth);
        if (inner) wrapped = React.memo(inner, type.compare || undefined);
      } else if (typeof type === "object" && typeof type.render === "function") {
        const inner = wrapType(type.render, path + "f", depth);
        if (inner) wrapped = React.forwardRef((p, r) => inner(p, r));
      }
      if (wrapped) { ours.add(wrapped); cache.set(id, { type, wrapped }); }
      return wrapped;
    }
    return { state, wrap: (t) => wrapType(t, "root", 0), nameOfType };
  }

  // DM一覧の行の右端に付けるボタン
  const IconBtnMod = metro.findByProps("IconButton");
  const assetId = (...names) => { for (const n of names) { const id = ui.assets.getAssetIDByName(n); if (id) return id; } };
  function RowButton({ ch }) {
    const RN = metro.common.ReactNative;
    const [, tick] = React.useState(0);
    React.useEffect(() => {
      const f = () => tick((n) => n + 1);
      listeners.add(f);
      return () => { listeners.delete(f); };
    }, []);
    const done = sentToday(ch.id);
    const icon = done ? assetId("CheckmarkLargeIcon", "CheckmarkSmallIcon") : assetId("SendMessageIcon", "SunIcon");
    const label = done ? "モーニングコールを送る（今日は送信済み）" : "モーニングコールを送る";
    const onPress = () => send(ch);
    const inner = IconBtnMod && IconBtnMod.IconButton
      ? React.createElement(IconBtnMod.IconButton, { icon, size: "sm", variant: done ? "tertiary" : "secondary", onPress, accessibilityLabel: label })
      : React.createElement(RN.TouchableOpacity, { onPress, accessibilityLabel: label, hitSlop: 8 }, React.createElement(RN.Text, { style: { fontSize: 20 } }, done ? "✅" : "☀️"));
    return React.createElement(RN.View, { style: { marginLeft: 8, alignSelf: "center" } }, inner);
  }
  function addRowButton(node, ch) {
    const isContent = (x) => React.isValidElement(x) && x.props && x.props.channel && "hasNameplate" in x.props && "hasActivity" in x.props;
    const walk = (n) => {
      if (!React.isValidElement(n) || !n.props) return null;
      const c = n.props.children;
      const kids = c === undefined || c === null ? [] : Array.isArray(c) ? c : [c];
      const at = kids.findIndex(isContent);
      if (at >= 0) {
        const copy = kids.slice();
        copy.splice(at + 1, 0, React.createElement(RowButton, { key: "mc-row", ch }));
        return React.cloneElement(n, undefined, ...copy);
      }
      for (let i = 0; i < kids.length; i++) {
        const r = walk(kids[i]);
        if (r) { const copy = kids.slice(); copy[i] = r; return React.cloneElement(n, undefined, ...copy); }
      }
      return null;
    };
    return walk(node);
  }
  let rowStatus = "まだ一覧の行が描かれていません（DM一覧を少しスクロールしてください）";
  // 一覧はプラグインより先に描かれることがあるので、行が作られる瞬間に自分の部品へ差し替える
  const rowCache = new WeakMap();
  function rowTypeFor(Base) {
    let W = rowCache.get(Base);
    if (W) return W;
    W = React.memo(function MorningCallRow(props) {
      const res = Base.type(props);
      try {
        const ch = props.channel;
        if (!S.rowButton || !ch || ch.type !== 1) return res;
        const out = addRowButton(res, ch);
        rowStatus = out ? "表示中" : "行の作りが想定と違います";
        return out || res;
      } catch (e) { rowStatus = "エラー: " + e.message; return res; }
    });
    ours.add(W);
    rowCache.set(Base, W);
    return W;
  }
  function patchRows() {
    const jsx = metro.findByProps("jsx", "jsxs");
    const Base = metro.findByTypeName("MessagesItemChannelBase");
    if (!jsx) { rowStatus = "描画の部品が見つかりません"; return; }
    if (!Base || typeof Base.type !== "function") { rowStatus = "DM一覧の部品が見つかりません"; return; }
    const swap = (args, ret) => {
      if (args[0] !== Base || !ret) return;
      const props = Object.assign({}, ret.props);
      if (ret.key !== null && ret.key !== undefined) props.key = ret.key;
      return React.createElement(rowTypeFor(Base), props);
    };
    unpatches.push(patcher.after("jsx", jsx, swap));
    unpatches.push(patcher.after("jsxs", jsx, swap));
  }

  let unpatches = [];
  function onLoad() {
    try { patchRows(); } catch (e) { rowStatus = "エラー: " + e.message; }
    unpatches.push(patcher.before("openLazy", LazySheet, (args) => {
      const comp = args[0], key = args[1], props = args[2];
      const ch = findChannel(props, key);
      if (!ch || !comp || typeof comp.then !== "function") {
        if (S.debug) toast("メニュー名: " + key);
        return;
      }
      // 内側までたどるのはDM一覧の長押しメニューだけ。プロフィールなど他の画面は表面だけ見る
      const inj = makeInjector(ch, /^ChannelLongPress-/.test(String(key)));
      args[0] = comp.then((mod) => {
        const orig = mod && mod.default ? mod.default : mod;
        const wrapped = inj.wrap(orig);
        if (S.debug) setTimeout(() => {
          if (inj.state.owner) return toast("v5: ボタンを追加しました");
          const info = "v5 " + String(key).replace(/\d+/g, "#") + " type=" + typeof orig + " wrap=" + !!wrapped + " | " + inj.state.seen.join(" > ");
          try { metro.common.clipboard.setString(info); } catch (e) {}
          toast("v5: 追加できませんでした。調査結果をコピーしました");
        }, 1200);
        return wrapped ? { __esModule: true, default: wrapped } : mod;
      });
    }));
    try {
      unpatches.push(commands.registerCommand({
        name: "mc",
        displayName: "mc",
        description: "このDMにモーニングコールを送る",
        displayDescription: "このDMにモーニングコールを送る",
        options: [],
        applicationId: "-1",
        inputType: 1,
        type: 1,
        execute: (_args, ctx) => {
          const ch = ctx && ctx.channel;
          if (!ch) return;
          return { content: textFor(ch) };
        },
      }));
    } catch (e) {}
  }
  function onUnload() { unpatches.forEach((u) => { try { u(); } catch (e) {} }); unpatches = []; }

  function Settings() {
    storage.useProxy(S);
    const F = ui.components.Forms;
    const h = React.createElement;
    return h(metro.common.ReactNative.ScrollView, { style: { flex: 1 } },
      h(F.FormSection, { title: "送る文章" },
        h(F.FormInput, { title: "（名前）と書くと、相手の名前に置き換わります", value: S.text, onChange: (v) => (S.text = v), multiline: true, placeholder: "（名前）おはよう！" }),
        h(F.FormRow, { label: "文章の先頭に（名前）を入れる", onPress: () => { S.text = "（名前）" + S.text; } }),
        h(F.FormText, null, "かっこは全角でも半角でも使えます。"),
        h(F.FormText, null, "例: " + String(S.text || "").replace(NAME_TAG, "たろう"))),
      h(F.FormSection, { title: "DM一覧のボタン" },
        h(F.FormSwitchRow, { label: "名前の横にボタンを出す", subLabel: "切り替えたあと、DM一覧を少しスクロールすると反映されます", value: S.rowButton, onValueChange: (v) => (S.rowButton = v) }),
        h(F.FormText, null, "ボタンの状態: " + rowStatus)),
      h(F.FormSection, { title: "使い方" },
        h(F.FormText, null, "DM一覧の右端のボタンを押すと、確認なしですぐ送られます。今日送った相手はチェックマークになります。長押しメニューと /mc でも送れます。")),
      h(F.FormSection, { title: "うまく出ないとき" },
        h(F.FormSwitchRow, { label: "メニュー名を表示する（調査用）", subLabel: "長押ししたとき、メニューの名前を画面に出します", value: S.debug, onValueChange: (v) => (S.debug = v) })));
  }

  return { onLoad, onUnload, settings: Settings };
})()
