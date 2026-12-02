import React from 'react';
import { useParams } from 'react-router-dom';
import BookTravel from './BookTravel';

/**
 * /travel-request/:id/edit — a Draft / Needs More Info request is edited
 * in the same Book Travel form used to add it, so only the sections of its
 * request type show (Car: cars only; Train / Flight: journeys, with the car
 * add-on / hotel only when they were booked). Submitting replaces the same
 * request (same ID) and sends it into the approval workflow again.
 */
const TravelRequestForm = () => {
  const { id } = useParams();
  return <BookTravel key={id} editId={Number(id) || null} />;
};

export default TravelRequestForm;
