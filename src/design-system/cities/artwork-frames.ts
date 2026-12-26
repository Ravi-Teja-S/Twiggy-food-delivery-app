import type { CityArtworkFrames, CityId } from "./types";

import bengaluruCultureFrame01 from "../../../images/Bangalore/frames/culture/culture-frame-01-ready.png";
import bengaluruCultureFrame02 from "../../../images/Bangalore/frames/culture/culture-frame-02-thread.png";
import bengaluruCultureFrame03 from "../../../images/Bangalore/frames/culture/culture-frame-03-tie.png";
import bengaluruDeliveryFrame01 from "../../../images/Bangalore/frames/delivery/delivery-frame-01-start.png";
import bengaluruDeliveryFrame02 from "../../../images/Bangalore/frames/delivery/delivery-frame-02-roll.png";
import bengaluruDeliveryFrame03 from "../../../images/Bangalore/frames/delivery/delivery-frame-03-roll.png";
import bengaluruEmptyFrame01 from "../../../images/Bangalore/frames/empty/empty-frame-01-rest.png";
import bengaluruEmptyFrame02 from "../../../images/Bangalore/frames/empty/empty-frame-02-inhale.png";
import bengaluruEmptyFrame03 from "../../../images/Bangalore/frames/empty/empty-frame-03-exhale.png";
import bengaluruKitchenSpecialityFrame01 from "../../../images/Bangalore/frames/kitchen-speciality/kitchen-frame-01-step-a.png";
import bengaluruKitchenSpecialityFrame02 from "../../../images/Bangalore/frames/kitchen-speciality/kitchen-frame-02-step-b.png";
import bengaluruKitchenSpecialityFrame03 from "../../../images/Bangalore/frames/kitchen-speciality/kitchen-frame-03-step-a.png";
import bengaluruNoticeBoardFrame01 from "../../../images/Bangalore/frames/notice-board/notice-frame-01-look-left.png";
import bengaluruNoticeBoardFrame02 from "../../../images/Bangalore/frames/notice-board/notice-frame-02-smile-front.png";
import bengaluruNoticeBoardFrame03 from "../../../images/Bangalore/frames/notice-board/notice-frame-03-look-right.png";
import chennaiCultureFrame01 from "../../../images/Chennai/frames/culture/culture-frame-01-start.png";
import chennaiCultureFrame02 from "../../../images/Chennai/frames/culture/culture-frame-02-dance.png";
import chennaiCultureFrame03 from "../../../images/Chennai/frames/culture/culture-frame-03-return.png";
import chennaiDeliveryFrame01 from "../../../images/Chennai/frames/delivery/delivery-frame-01-start.png";
import chennaiDeliveryFrame02 from "../../../images/Chennai/frames/delivery/delivery-frame-02-pedal.png";
import chennaiDeliveryFrame03 from "../../../images/Chennai/frames/delivery/delivery-frame-03-pedal.png";
import chennaiEmptyFrame01 from "../../../images/Chennai/frames/empty/empty-frame-01-tail-left.png";
import chennaiEmptyFrame02 from "../../../images/Chennai/frames/empty/empty-frame-02-tail-center.png";
import chennaiEmptyFrame03 from "../../../images/Chennai/frames/empty/empty-frame-03-tail-right.png";
import chennaiKitchenSpecialityFrame01 from "../../../images/Chennai/frames/kitchen-speciality/kitchen-speciality-frame-01.png";
import chennaiKitchenSpecialityFrame02 from "../../../images/Chennai/frames/kitchen-speciality/kitchen-speciality-frame-02.png";
import chennaiKitchenSpecialityFrame03 from "../../../images/Chennai/frames/kitchen-speciality/kitchen-speciality-frame-03.png";
import chennaiNoticeBoardFrame01 from "../../../images/Chennai/frames/notice-board/notice-board-frame-01-cup-raised.png";
import chennaiNoticeBoardFrame02 from "../../../images/Chennai/frames/notice-board/notice-board-frame-02-sip.png";
import chennaiNoticeBoardFrame03 from "../../../images/Chennai/frames/notice-board/notice-board-frame-03-cup-lowered.png";
import delhiCultureFrame01 from "../../../images/Delhi/frames/culture/culture-frame-01.png";
import delhiCultureFrame02 from "../../../images/Delhi/frames/culture/culture-frame-02.png";
import delhiCultureFrame03 from "../../../images/Delhi/frames/culture/culture-frame-03.png";
import delhiDeliveryFrame01 from "../../../images/Delhi/frames/delivery/delivery-frame-01.png";
import delhiDeliveryFrame02 from "../../../images/Delhi/frames/delivery/delivery-frame-02.png";
import delhiDeliveryFrame03 from "../../../images/Delhi/frames/delivery/delivery-frame-03.png";
import delhiEmptyFrame01 from "../../../images/Delhi/frames/empty/empty-frame-01.png";
import delhiEmptyFrame02 from "../../../images/Delhi/frames/empty/empty-frame-02.png";
import delhiEmptyFrame03 from "../../../images/Delhi/frames/empty/empty-frame-03.png";
import delhiKitchenSpecialityFrame01 from "../../../images/Delhi/frames/kitchen-speciality/kitchen-speciality-frame-01.png";
import delhiKitchenSpecialityFrame02 from "../../../images/Delhi/frames/kitchen-speciality/kitchen-speciality-frame-02.png";
import delhiKitchenSpecialityFrame03 from "../../../images/Delhi/frames/kitchen-speciality/kitchen-speciality-frame-03.png";
import delhiNoticeBoardFrame01 from "../../../images/Delhi/frames/notice-board/notice-board-frame-01.png";
import delhiNoticeBoardFrame02 from "../../../images/Delhi/frames/notice-board/notice-board-frame-02.png";
import delhiNoticeBoardFrame03 from "../../../images/Delhi/frames/notice-board/notice-board-frame-03.png";
import hyderabadCultureFrame01 from "../../../images/Hyderabad/frames/culture/culture-frame-01.png";
import hyderabadCultureFrame02 from "../../../images/Hyderabad/frames/culture/culture-frame-02.png";
import hyderabadCultureFrame03 from "../../../images/Hyderabad/frames/culture/culture-frame-03.png";
import hyderabadDeliveryFrame01 from "../../../images/Hyderabad/frames/delivery/delivery-frame-01.png";
import hyderabadDeliveryFrame02 from "../../../images/Hyderabad/frames/delivery/delivery-frame-02.png";
import hyderabadDeliveryFrame03 from "../../../images/Hyderabad/frames/delivery/delivery-frame-03.png";
import hyderabadEmptyFrame01 from "../../../images/Hyderabad/frames/empty/empty-frame-01.png";
import hyderabadEmptyFrame02 from "../../../images/Hyderabad/frames/empty/empty-frame-02.png";
import hyderabadEmptyFrame03 from "../../../images/Hyderabad/frames/empty/empty-frame-03.png";
import hyderabadKitchenSpecialityFrame01 from "../../../images/Hyderabad/frames/kitchen-speciality/kitchen-speciality-frame-01.png";
import hyderabadKitchenSpecialityFrame02 from "../../../images/Hyderabad/frames/kitchen-speciality/kitchen-speciality-frame-02.png";
import hyderabadKitchenSpecialityFrame03 from "../../../images/Hyderabad/frames/kitchen-speciality/kitchen-speciality-frame-03.png";
import hyderabadNoticeBoardFrame01 from "../../../images/Hyderabad/frames/notice-board/notice-board-frame-01.png";
import hyderabadNoticeBoardFrame02 from "../../../images/Hyderabad/frames/notice-board/notice-board-frame-02.png";
import hyderabadNoticeBoardFrame03 from "../../../images/Hyderabad/frames/notice-board/notice-board-frame-03.png";
import mumbaiCultureFrame01 from "../../../images/Mumbai/frames/culture/culture-frame-01.png";
import mumbaiCultureFrame02 from "../../../images/Mumbai/frames/culture/culture-frame-02.png";
import mumbaiCultureFrame03 from "../../../images/Mumbai/frames/culture/culture-frame-03.png";
import mumbaiDeliveryFrame01 from "../../../images/Mumbai/frames/dabbawala/dabbawala-frame-01.png";
import mumbaiDeliveryFrame02 from "../../../images/Mumbai/frames/dabbawala/dabbawala-frame-02.png";
import mumbaiDeliveryFrame03 from "../../../images/Mumbai/frames/dabbawala/dabbawala-frame-03.png";
import mumbaiEmptyFrame01 from "../../../images/Mumbai/frames/empty/empty-frame-01.png";
import mumbaiEmptyFrame02 from "../../../images/Mumbai/frames/empty/empty-frame-02.png";
import mumbaiEmptyFrame03 from "../../../images/Mumbai/frames/empty/empty-frame-03.png";
import mumbaiKitchenSpecialityFrame01 from "../../../images/Mumbai/frames/kitchen-speciality/kitchen-speciality-frame-01.png";
import mumbaiKitchenSpecialityFrame02 from "../../../images/Mumbai/frames/kitchen-speciality/kitchen-speciality-frame-02.png";
import mumbaiKitchenSpecialityFrame03 from "../../../images/Mumbai/frames/kitchen-speciality/kitchen-speciality-frame-03.png";
import mumbaiNoticeBoardFrame01 from "../../../images/Mumbai/frames/notice-board/notice-board-frame-01.png";
import mumbaiNoticeBoardFrame02 from "../../../images/Mumbai/frames/notice-board/notice-board-frame-02.png";
import mumbaiNoticeBoardFrame03 from "../../../images/Mumbai/frames/notice-board/notice-board-frame-03.png";
import puneCultureFrame01 from "../../../images/Pune/frames/culture/culture-frame-01.png";
import puneCultureFrame02 from "../../../images/Pune/frames/culture/culture-frame-02.png";
import puneCultureFrame03 from "../../../images/Pune/frames/culture/culture-frame-03.png";
import puneDeliveryFrame01 from "../../../images/Pune/frames/delivery/delivery-frame-01.png";
import puneDeliveryFrame02 from "../../../images/Pune/frames/delivery/delivery-frame-02.png";
import puneDeliveryFrame03 from "../../../images/Pune/frames/delivery/delivery-frame-03.png";
import puneEmptyFrame01 from "../../../images/Pune/frames/empty/empty-frame-01.png";
import puneEmptyFrame02 from "../../../images/Pune/frames/empty/empty-frame-02.png";
import puneEmptyFrame03 from "../../../images/Pune/frames/empty/empty-frame-03.png";
import puneKitchenSpecialityFrame01 from "../../../images/Pune/frames/kitchen-speciality/kitchen-speciality-frame-01.png";
import puneKitchenSpecialityFrame02 from "../../../images/Pune/frames/kitchen-speciality/kitchen-speciality-frame-02.png";
import puneKitchenSpecialityFrame03 from "../../../images/Pune/frames/kitchen-speciality/kitchen-speciality-frame-03.png";
import puneNoticeBoardFrame01 from "../../../images/Pune/frames/notice-board/notice-board-frame-01.png";
import puneNoticeBoardFrame02 from "../../../images/Pune/frames/notice-board/notice-board-frame-02.png";
import puneNoticeBoardFrame03 from "../../../images/Pune/frames/notice-board/notice-board-frame-03.png";

export const cityArtworkFrames: Record<CityId, CityArtworkFrames> = {
  bengaluru: {
    culture: [bengaluruCultureFrame01, bengaluruCultureFrame02, bengaluruCultureFrame03],
    delivery: [bengaluruDeliveryFrame01, bengaluruDeliveryFrame02, bengaluruDeliveryFrame03],
    empty: [bengaluruEmptyFrame01, bengaluruEmptyFrame02, bengaluruEmptyFrame03],
    kitchenSpeciality: [bengaluruKitchenSpecialityFrame01, bengaluruKitchenSpecialityFrame02, bengaluruKitchenSpecialityFrame03],
    noticeBoard: [bengaluruNoticeBoardFrame01, bengaluruNoticeBoardFrame02, bengaluruNoticeBoardFrame03],
  },
  mumbai: {
    culture: [mumbaiCultureFrame01, mumbaiCultureFrame02, mumbaiCultureFrame03],
    delivery: [mumbaiDeliveryFrame01, mumbaiDeliveryFrame02, mumbaiDeliveryFrame03],
    empty: [mumbaiEmptyFrame01, mumbaiEmptyFrame02, mumbaiEmptyFrame03],
    kitchenSpeciality: [mumbaiKitchenSpecialityFrame01, mumbaiKitchenSpecialityFrame02, mumbaiKitchenSpecialityFrame03],
    noticeBoard: [mumbaiNoticeBoardFrame01, mumbaiNoticeBoardFrame02, mumbaiNoticeBoardFrame03],
  },
  delhi: {
    culture: [delhiCultureFrame01, delhiCultureFrame02, delhiCultureFrame03],
    delivery: [delhiDeliveryFrame01, delhiDeliveryFrame02, delhiDeliveryFrame03],
    empty: [delhiEmptyFrame01, delhiEmptyFrame02, delhiEmptyFrame03],
    kitchenSpeciality: [delhiKitchenSpecialityFrame01, delhiKitchenSpecialityFrame02, delhiKitchenSpecialityFrame03],
    noticeBoard: [delhiNoticeBoardFrame01, delhiNoticeBoardFrame02, delhiNoticeBoardFrame03],
  },
  pune: {
    culture: [puneCultureFrame01, puneCultureFrame02, puneCultureFrame03],
    delivery: [puneDeliveryFrame01, puneDeliveryFrame02, puneDeliveryFrame03],
    empty: [puneEmptyFrame01, puneEmptyFrame02, puneEmptyFrame03],
    kitchenSpeciality: [puneKitchenSpecialityFrame01, puneKitchenSpecialityFrame02, puneKitchenSpecialityFrame03],
    noticeBoard: [puneNoticeBoardFrame01, puneNoticeBoardFrame02, puneNoticeBoardFrame03],
  },
  hyderabad: {
    culture: [hyderabadCultureFrame01, hyderabadCultureFrame02, hyderabadCultureFrame03],
    delivery: [hyderabadDeliveryFrame01, hyderabadDeliveryFrame02, hyderabadDeliveryFrame03],
    empty: [hyderabadEmptyFrame01, hyderabadEmptyFrame02, hyderabadEmptyFrame03],
    kitchenSpeciality: [hyderabadKitchenSpecialityFrame01, hyderabadKitchenSpecialityFrame02, hyderabadKitchenSpecialityFrame03],
    noticeBoard: [hyderabadNoticeBoardFrame01, hyderabadNoticeBoardFrame02, hyderabadNoticeBoardFrame03],
  },
  chennai: {
    culture: [chennaiCultureFrame01, chennaiCultureFrame02, chennaiCultureFrame03],
    delivery: [chennaiDeliveryFrame01, chennaiDeliveryFrame02, chennaiDeliveryFrame03],
    empty: [chennaiEmptyFrame01, chennaiEmptyFrame02, chennaiEmptyFrame03],
    kitchenSpeciality: [chennaiKitchenSpecialityFrame01, chennaiKitchenSpecialityFrame02, chennaiKitchenSpecialityFrame03],
    noticeBoard: [chennaiNoticeBoardFrame01, chennaiNoticeBoardFrame02, chennaiNoticeBoardFrame03],
  },
};
