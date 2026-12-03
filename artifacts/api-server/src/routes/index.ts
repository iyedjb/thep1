import { Router, type IRouter } from "express";
import healthRouter from "./health";
import authRouter from "./auth";
import dashboardRouter from "./dashboard";
import campaignsRouter from "./campaigns";
import keywordsRouter from "./keywords";
import trendsRouter from "./trends";
import generatorRouter from "./generator";
import drcashRouter from "./drcash";
import googleAdsAuthRouter from "./google-ads-auth";
import mercadopagoRouter from "./mercadopago";
import adminRouter from "./admin";
import trackingRouter from "./tracking";
import postbacksRouter from "./postbacks";
import offerAgentRouter, { offerAgentPublicRouter } from "./offer-agent";
import productRadarRouter from "./product-radar";

const router: IRouter = Router();

router.use(healthRouter);
// Must come before generatorRouter's catch-all /public/:slug handler.
router.use(offerAgentPublicRouter);
router.use(authRouter);
router.use(googleAdsAuthRouter);
router.use(mercadopagoRouter);
router.use(adminRouter);
router.use(trackingRouter);
router.use(postbacksRouter);
router.use(dashboardRouter);
router.use(campaignsRouter);
router.use(keywordsRouter);
router.use(trendsRouter);
router.use(generatorRouter);
router.use(drcashRouter);
router.use(offerAgentRouter);
router.use(productRadarRouter);

export default router;
