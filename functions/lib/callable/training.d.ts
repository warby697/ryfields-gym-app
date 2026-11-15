export declare const saveWorkoutSets: import("firebase-functions/v2/https").CallableFunction<any, Promise<{
    ok: boolean;
    date: string;
}>, unknown>;
export declare const getWorkoutLogs: import("firebase-functions/v2/https").CallableFunction<any, Promise<{
    logs: {
        date: string;
        entries: unknown[];
    }[];
    today: string;
}>, unknown>;
export declare const swapPlanExercise: import("firebase-functions/v2/https").CallableFunction<any, Promise<{
    ok: boolean;
}>, unknown>;
export declare const addPlanExercise: import("firebase-functions/v2/https").CallableFunction<any, Promise<{
    ok: boolean;
}>, unknown>;
export declare const removePlanExercise: import("firebase-functions/v2/https").CallableFunction<any, Promise<{
    ok: boolean;
}>, unknown>;
export declare const movePlanExercise: import("firebase-functions/v2/https").CallableFunction<any, Promise<{
    ok: boolean;
}>, unknown>;
export declare const renamePlanDay: import("firebase-functions/v2/https").CallableFunction<any, Promise<{
    ok: boolean;
}>, unknown>;
