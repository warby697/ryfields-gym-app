export declare const listArticles: import("firebase-functions/v2/https").CallableFunction<any, Promise<{
    articles: {
        slug: string;
        title: string;
        summary: string;
        imageUrl: string;
        publishedAt: number | null;
    }[];
}>, unknown>;
export declare const getArticle: import("firebase-functions/v2/https").CallableFunction<any, Promise<{
    slug: string;
    title: string;
    summary: string;
    imageUrl: string;
    author: string;
    publishedAt: number | null;
    blocks: {
        t: "h2" | "h3" | "p";
        text: string;
    }[];
}>, unknown>;
