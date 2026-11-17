/**
 * ビルド時に埋め込まれた OAuth クライアント。
 * 仕様: docs/spec/build.md
 * rollup（@rollup/plugin-replace）がプレースホルダーを文字列リテラルに置き換える。
 * 置き換えの無い環境（node --test の型ストリッピング、tsc --noEmit）でも読み込めるよう typeof で守る。
 */
declare const __YTLC_EMBEDDED_CLIENT_ID__: string;
declare const __YTLC_EMBEDDED_CLIENT_SECRET__: string;

/** ビルド時に埋め込まれた OAuth クライアント。埋め込みなしなら空文字列。 */
export const EMBEDDED_CLIENT: { clientId: string; clientSecret: string } = {
	clientId: typeof __YTLC_EMBEDDED_CLIENT_ID__ === "string" ? __YTLC_EMBEDDED_CLIENT_ID__ : "",
	clientSecret: typeof __YTLC_EMBEDDED_CLIENT_SECRET__ === "string" ? __YTLC_EMBEDDED_CLIENT_SECRET__ : "",
};
